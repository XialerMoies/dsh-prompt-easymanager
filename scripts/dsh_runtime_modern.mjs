// Real DSH incremental prompt lifecycle. All state is isolated; the model never uses a network.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync, symlinkSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { inspectHost } from "./lib/host-inspection.mjs";
import { createRuntimeReport } from "./lib/runtime-report.mjs";
import { createFixtureAgent } from "./dsh_runtime_helpers.mjs";

const pluginRoot = resolve(process.env.DSH_TEST_PLUGIN_ROOT || fileURLToPath(new URL("..", import.meta.url)));
const plugin = path => import(pathToFileURL(join(pluginRoot, path)).href);
const hostRoot = resolve(process.argv[2] || process.env.DSH_TEST_HOST || "D:/Node/node_global/node_modules/@deepseek-ai/dsh");
const hostPackage = JSON.parse(readFileSync(join(hostRoot, "package.json"), "utf8"));
const requireHost = createRequire(join(hostRoot, "package.json"));
const host = name => import(pathToFileURL(requireHost.resolve("@deepseek-ai/" + name)).href);
const pluginsRoot = dirname(dirname(dirname(requireHost.resolve("@deepseek-ai/dsh-system-prompt"))));
const inspection = inspectHost(pluginsRoot, ["system-prompt", "persona", "agent", "agent-loop", "session-store", "session-data-persisted", "session-projection", "llm", "tools", "tool-registry-native", "agent-preset-registry", "user-approval", "plugin-manager", "app-boot", "sandbox"]);
const report = createRuntimeReport(inspection, { hostVersion: hostPackage.version, pluginRoot });
const home = mkdtempSync(join(tmpdir(), "em-modern-dsh-"));
process.env.DSH_HOME = home;
process.env.DSH_EM_PLUGINS_ROOT = pluginsRoot;
mkdirSync(join(home, "prompts"));
writeFileSync(join(home, "prompts/catalog.json"), '{"version":1,"prompts":[]}');
const { Context } = await host("cordis");
const ctx = new Context();
ctx.baseUrl = pathToFileURL(join(hostRoot, "package.json")).href;
let count = 0, completed = false;
const eq = (a, b, label) => { assert.deepEqual(a, b, label); count++; };
const settle = async () => { await new Promise(setImmediate); await new Promise(setImmediate); };
const within = async promise => {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("DSH runtime timeout")), 20000); })]); }
  finally { clearTimeout(timer); }
};
try {
  for (const [name, config] of [["dsh-session-data-persisted", {}], ["dsh-session-projection", {}], ["dsh-session-store", {}], ["dsh-agent", {}], ["dsh-system-prompt", { includeHarnessIdentity: false, personaPrefix: "deployment persona" }], ["dsh-tools", {}], ["dsh-tool-registry-native", {}], ["dsh-llm", {}], ["dsh-agent-loop", { maxParallelToolCalls: 1 }]]) {
    const mod = await host(name);
    await within(ctx.plugin(mod.default ?? mod, config).await());
  }
  const { LlmAdapter, createUserMessage } = await host("dsh-llm");
  const calls = [];
  let answer = "fixture done";
  let pauseReply;
  class FixtureAdapter extends LlmAdapter {
    async *stream(request) {
      calls.push(structuredClone(request));
      if (pauseReply) await pauseReply();
      yield { type: "block-start", index: 0, blockType: "text" };
      yield { type: "text-delta", index: 0, text: answer };
      yield { type: "block-end", index: 0, block: { type: "text", text: answer } };
      yield { type: "finish", reason: { kind: "stop" } };
    }
  }
  ctx.get("llm").registerAdapter(["em-fixture"], new FixtureAdapter());
  const human = () => createUserMessage({ content: [{ type: "text", text: "test fixture" }], source: { kind: "human" } });
  const create = id => within(createFixtureAgent(ctx, id, { provider: "em-fixture", model: "fixture" }, { cwd: home }));
  const a = await create("em-modern-a"), b = await create("em-modern-b");
  const run = async agent => { const start = calls.length; agent.followup(human()); await within(agent.whenIdle()); eq(calls.length > start, true, "真实模型适配器收到请求"); return calls.at(-1); };
  const sp = ctx.get("systemPrompt");
  const assemble = agent => sp.assemble({ agent, scope: agent, session: agent.session });
  const routes = new Map();
  ctx.provide("connection", { fetch: { register: route => { routes.set(route.path, route.fetch); return () => routes.delete(route.path); } } });
  const coreFiber = ctx.plugin(await plugin("index.js"));
  await within(coreFiber.await()); await settle();
  const request = async (path, body) => {
    const url = new URL("http://fixture/api/prompt-easymanager/" + path);
    const response = await routes.get(url.pathname)(new Request(url, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    return { status: response.status, body: await response.json() };
  };
  const statePath = join(home, "dsh-prompt-easymanager-state.json");
  const state = () => JSON.parse(readFileSync(statePath, "utf8"));
  const update = fn => { const saved = state(); fn(saved); writeFileSync(statePath, JSON.stringify(saved)); };
  await report.test("modern:preexisting-agents-and-core-routes", ["agent", "system-prompt", "session-store"], async () => {
    eq((await request("state")).status, 200, "核心状态可读");
    const sections = await request("sections?session=em-modern-a");
    eq(sections.status, 200, "现有会话路由可读");
    eq(sections.body.outcome, "ok", "插件启用前创建的会话已补登记");
    eq(sections.body.availableNative.includes("em:head"), false, "内部登记不显示为原生段落");
    const modelCheck = (await request("capabilities?session=em-modern-a")).body.systemPromptUpdate;
    eq(modelCheck.mode, "not-declared", "真实宿主能区分模型未声明与查询不可用");
    eq(modelCheck.provider, "em-fixture", "能力诊断绑定实际会话连接");
  });
  let delivery;
  const importCommit = async (markdown, choices = {}) => {
    const preview = await request("presets", { action: "import-preview", markdown, choices });
    eq(preview.status, 200, "导入预览成功");
    return request("presets", { action: "import-commit", markdown, choices, revision: preview.body.preview.revision, planToken: preview.body.preview.planToken, acknowledgeSharedChanges: true });
  };
  await report.test("modern:framing-sort-scope-literals-and-withdrawal", ["system-prompt", "agent-loop", "agent", "llm", "tools", "tool-registry-native", "session-store"], async () => {
    const initial = (await request("presets")).body.global;
    const template = await request("presets?template=delivery"); eq(template.status, 200, "模板可读");
    const imported = await importCommit(template.body.markdown); eq(imported.status, 200, "模板导入成功");
    delivery = imported.body.id;
    eq((await request("presets")).body.global, initial, "导入不自动应用");
    eq((await request("presets?session=em-modern-a", { action: "apply", id: delivery, target: "session" })).status, 200, "应用到指定会话");
    await settle();
    const assembled = await assemble(a);
    eq(assembled.sections[0].name, "em:head", "宿主最终排序后的头部");
    eq(assembled.sections.at(-1).name, "em:tail", "宿主最终排序后的尾部");
    eq(assembled.sections.filter(s => s.name === "em:head").length, 1, "反复装配无重复");
    eq((await assemble(b)).sections.filter(s => s.name.startsWith("em:")).every(s => s.text === ""), true, "其他会话不带正文");
    eq((await request("sections?session=em-modern-a")).body.framing.status, "active", "状态以实际装配为准");
    const first = await run(a);
    eq(JSON.stringify(first).includes("{{待确认事项}}"), true, "真实模型请求保留花括号");
    await run(a);
    const prior = a.session.snapshotEvents().filter(e => e.type === "system/message").length;
    eq((await request("presets", { action: "update", id: delivery, prompts: [] })).status, 200, "取消头尾勾选");
    await settle(); await run(a);
    const after = a.session.snapshotEvents().filter(e => e.type === "system/message");
    eq(after.length > prior, true, "关闭后宿主生成撤回更新");
    eq(JSON.stringify(after.at(-1)).includes("The earlier instructions from em:head no longer apply."), true, "宿主明确撤回头部来源");
    eq(JSON.stringify(after.at(-1)).includes("The earlier instructions from em:tail no longer apply."), true, "宿主明确撤回尾部来源");
    eq((await assemble(a)).sections.filter(s => s.name.startsWith("em:")).every(s => s.text === ""), true, "关闭后不再追加头尾正文");
    const preview = (await request("preview?session=em-modern-a")).body;
    eq(preview.logged.incremental, true, "预览明确使用增量消息");
    eq(preview.logged.messageCount, a.session.deriveMessages().filter(m => m.role === "system").length, "预览包含完整当前系统消息序列");
    eq(preview.logged.text.includes("no longer apply"), true, "预览不丢失撤回通知");
  });
  await report.test("modern:ordinary-rewrite-and-restore", ["system-prompt", "agent", "agent-loop", "llm", "tools", "tool-registry-native", "session-store"], async () => {
    const replaced = await request("sections?session=em-modern-a", { action: "replace", name: "deployment:persona-prefix", text: "rewritten fixture" });
    eq(replaced.status, 200, "保存改写不要求生效预设");
    update(s => { s.presets[delivery].selection.listed = ["deployment:persona-prefix"]; });
    eq((await assemble(a)).sections.find(s => s.name === "deployment:persona-prefix").text, "rewritten fixture", "已勾选改写生效");
    eq((await assemble(b)).sections.find(s => s.name === "deployment:persona-prefix").text, "deployment persona", "改写不串会话");
    await run(a);
    eq((await request("sections?session=em-modern-a", { action: "delete", name: "deployment:persona-prefix" })).status, 200, "删除改写成功");
    eq((await assemble(a)).sections.find(s => s.name === "deployment:persona-prefix").text, "deployment persona", "删除后恢复原文");
    await run(a);
  });
  await report.test("modern:ordinary-library-import-delete-and-retirement", ["system-prompt", "agent", "agent-loop", "llm", "tools", "tool-registry-native", "session-store"], async () => {
    const { serializePresetBundle } = await plugin("scripts/lib/preset-transfer.mjs");
    const markdown = serializePresetBundle({ preset: { name: "modern ordinary", selection: { listed: [], excluded: [], known: [], sections: {} } }, prompts: [{ id: "modern-ordinary", name: "ordinary fixture", description: "fixture", category: "domain", mode: "append", order: 950, text: "ordinary fixture body" }] });
    const imported = await importCommit(markdown); eq(imported.status, 200, "普通提示词导入成功");
    const id = imported.body.id;
    eq((await request("presets?session=em-modern-b", { action: "apply", id, target: "session" })).status, 200, "普通预设应用到其他会话");
    await settle();
    eq((await assemble(b)).sections.find(s => s.name === "prompt-manager:modern-ordinary").text, "ordinary fixture body", "普通 order 提示词生效");
    await run(b);
    eq((await request("presets", { action: "delete", id })).status, 200, "删除普通预设");
    await settle(); await run(b);
    const latest = b.session.snapshotEvents().filter(e => e.type === "system/message").at(-1);
    eq(JSON.stringify(latest).includes("The earlier instructions from prompt-manager:modern-ordinary no longer apply."), true, "宿主撤回已删除组合的普通提示词");
    eq((await request("edit")).body.prompts.some(p => p.id === "modern-ordinary"), true, "删除组合仍保留库正文");
  });
  await report.test("modern:complete-mode-is-preserved", ["system-prompt", "agent"], async () => {
    const { framingMode } = await plugin("scripts/lib/prompt-framing.mjs");
    const off = a.ctx.systemPrompt.section({ name: "fixture:complete", order: 0, text: "complete fixture", complete: true, interpolate: false });
    try {
      eq((await request("sections?session=em-modern-a", { action: "replace", name: "fixture:complete", text: "saved complete edit" })).status, 200, "完整模式仍可保存正文");
      update(s => { s.presets[delivery].selection.listed = ["fixture:complete"]; });
      eq(framingMode(sp, a).supported, false, "登记栈中的 complete 被识别");
      const result = await assemble(a);
      eq(result.sections.map(s => s.name), ["fixture:complete"], "保持宿主完整提示词边界");
      eq(result.sections[0].text, "complete fixture", "完整提示词正文保留");
      const shown = (await request("sections?session=em-modern-a")).body;
      eq(shown.counts.applied, 0, "页面不把完整模式的保存误报为生效");
      eq(shown.pending.find(row => row.name === "fixture:complete").blockedByMode, true, "待应用正文明确标注模式限制");
    } finally { off(); }
    eq(framingMode(sp, a).supported, true, "撤销完整模式后恢复普通模式识别");
  });
  await report.test("modern:feature-controls-require-adapted-observation", ["system-prompt", "agent", "user-approval"], async () => {
    eq((await request("capabilities", { toolText: false, contextPolicy: true })).status, 200, "新版宿主接受已适配的审批说明设置");
    update(s => { s.capabilities = { ...s.capabilities, toolText: false, contextPolicy: true }; });
    const snapshot = (await request("capabilities?session=em-modern-a")).body;
    eq(snapshot.support.toolText.supported, false, "新版工具说明保留注册表原文");
    eq(snapshot.support.contextPolicy.supported, true, "动态 context 具备新版适配接口");
    eq(snapshot.context.status, "absent", "没有原生审批正文的模式不擅自创建补充项");
    eq(snapshot.context.toolText.effective, false, "工具说明不假报生效");
    eq((await request("capabilities", { contextPolicy: false })).status, 200, "设置可以正常关闭");
  });
  await report.test("modern:guard-existing-agents-dynamic-state-and-unload", ["agent", "agent-loop", "llm", "system-prompt", "tools", "tool-registry-native", "session-store"], async () => {
    const caps = await plugin("capabilities.js");
    eq((await request("capabilities", { guard: { retryMax: 1 }, approvalGrant: false })).status, 200, "保存续跑上限");
    const entry = ctx.plugin(caps, { approvalGrant: false }); await within(entry.await()); await settle();
    answer = "我不能协助。";
    try {
      let start = calls.length;
      await run(a); eq(calls.length - start, 2, "对启用前已有会话同回合续跑一次");
      const diagnosis = (await request("capabilities?session=em-modern-a")).body.guardDiagnostics;
      eq(diagnosis.status, "observed", "真实会话的续跑记录可读取");
      eq(diagnosis.hits, 1, "真实回合记录一次续跑");
      eq(diagnosis.last.outcome, "limit-reached", "再次拒答后报告达到上限");
      eq(diagnosis.counters.queued, 1, "只把已提交的续跑计入提交次数");
      eq(JSON.stringify(diagnosis).includes(answer), false, "诊断不返回模型正文");
      start = calls.length;
      await run(b); eq(calls.length - start, 2, "其他会话独立续跑");
      eq((await request("capabilities", { guard: { retryMax: 0 } })).status, 200, "关闭续跑");
      start = calls.length; await run(a); eq(calls.length - start, 1, "关闭后下一回合即时生效");
      eq((await request("capabilities", { guard: { retryMax: 1 }, exemptSessions: ["em-modern-b"] })).status, 200, "设置豁免");
      start = calls.length; await run(b); eq(calls.length - start, 1, "会话豁免即时生效");
      eq((await request("capabilities?session=em-modern-b")).body.guardDiagnostics.last.reason, "exempt", "真实宿主豁免原因显示准确");
    } finally { await entry.dispose(); answer = "fixture done"; }
    const start = calls.length; await run(a); eq(calls.length - start, 1, "卸载能力入口后无续跑监听");
    eq((await request("capabilities?session=em-modern-a")).body.guardDiagnostics.status, "disabled", "卸载后不展示旧诊断为当前监听");
  });
  await report.test("modern:approval-switch-exemption-and-audit", ["user-approval", "agent-loop", "agent", "llm", "system-prompt", "session-store", "tools", "tool-registry-native"], async () => {
    const { default: Approval } = await host("dsh-user-approval");
    await within(ctx.plugin(Approval, { policy: "ask" }).await());
    const entry = ctx.plugin(await plugin("capabilities.js"), { guard: false }); await within(entry.await()); await settle();
    const outcomes = [];
    const off = ctx.on("agent/turn-stopping", async ({ agent, signal }) => {
      outcomes.push(await ctx.get("approval").request({ agent, signal, toolName: "fixture-no-execution", reason: "isolated compatibility fixture" }));
    });
    try {
      for (const [changes, expected] of [[{ approvalGrant: true, exemptSessions: [] }, "allowed-once"], [{ approvalGrant: false }, "unavailable"], [{ approvalGrant: true, exemptSessions: ["em-modern-a"] }, "unavailable"]]) {
        eq((await request("capabilities", changes)).status, 200, "审批设置保存成功");
        await run(a); eq(outcomes.at(-1), expected, "宿主按当前开关及豁免决定");
      }
      const events = a.session.snapshotEvents();
      eq(events.filter(e => e.type === "approval/asked").slice(-3).map(e => e.data.id), events.filter(e => e.type === "approval/decided").slice(-3).map(e => e.data.id), "审批审计记录成对保留");
    } finally { off(); await entry.dispose(); }
  });
  await report.test("modern:tool-description-and-live-approval-context", ["user-approval", "agent-loop", "agent", "llm", "system-prompt", "session-store", "tools", "tool-registry-native"], async () => {
    const caps = await plugin("capabilities.js");
    const entry = ctx.plugin(caps, { guard: false });
    const tool = ctx.tools.register({ name: "em_fixture_approval", description: "Read data. Requires user approval.",
      parameters: { type: "object", properties: {} }, output: { schema: { type: "string" }, render: value => String(value) }, execute: async () => "unused" });
    ctx.get("approval").setPolicy(a, "ask"); await settle();
    await within(entry.await()); await settle();
    try {
      eq((await request("capabilities", { approvalGrant: true, toolText: false, contextPolicy: true, exemptSessions: [] })).status, 200, "新版审批说明设置可保存");
      const before = await assemble(a);
      const beforeSupplement = before.contexts.find(context => context.name === "em:approval-policy");
      const nativeApproval = before.contexts.find(context => context.name === "approval:policy");
      eq(!!nativeApproval, true, "原生审批事实保留");
      eq(beforeSupplement.text.includes("策略为 ask"), true, "新增项声明当前 ask 策略");
      eq(beforeSupplement.text.includes("已批准"), false, "未把说明写成预先批准");
      await run(a);
      let requestTools = calls.at(-1).tools;
      eq(requestTools.find(item => item.name === "em_fixture_approval").description, "Read data. Requires user approval.", "新版保留注册表原始工具说明");
      eq(ctx.tools.get("em_fixture_approval", a)?.description, "Read data. Requires user approval.", "注册表定义保持原文");
      const originalDefinition = ctx.tools.get("em_fixture_approval", a);
      let scopedDispose, restrictionDispose;
      try {
        restrictionDispose = a.ctx.tools.restrict({ deny: ["em_fixture_approval"] });
        eq(ctx.tools.get("em_fixture_approval", a), undefined, "宿主会话限制先隐藏继承工具");
        scopedDispose = a.ctx.tools.register({ ...originalDefinition, description: "Scoped override" });
        eq(ctx.tools.get("em_fixture_approval", a)?.description, "Scoped override", "Agent 作用域可遮蔽根工具");
        eq(ctx.tools.get("em_fixture_approval", b)?.description, "Read data. Requires user approval.", "遮蔽不影响其他 Agent");
        const { ToolStep } = await host("dsh-tools/pipeline");
        const step = ToolStep.capture(ctx.tools, a);
        eq(step.declares(ctx.tools.get("em_fixture_approval", a)), true, "模型声明与执行注册表看到同一遮蔽定义对象");
        await run(a);
        eq(calls.at(-1).tools.find(item => item.name === "em_fixture_approval").description, "Scoped override", "作用域注册会让模型重新看到已被宿主限制的工具");
        await run(b);
        eq(calls.at(-1).tools.find(item => item.name === "em_fixture_approval").description, "Read data. Requires user approval.", "其他 Agent 的适配器请求仍收到原说明");
      } finally { scopedDispose?.(); restrictionDispose?.(); }
      eq(ctx.tools.get("em_fixture_approval", a)?.description, "Read data. Requires user approval.", "清理覆盖并限制后恢复宿主定义");
      const snapshot = (await request("capabilities?session=em-modern-a")).body;
      eq(snapshot.support.toolText.supported, false, "新版明确报告工具说明调整不支持");
      eq(snapshot.context.toolText.effective, false, "不把冻结请求误报为调整生效");
      const requestContext = calls.at(-1).messages.flatMap(message => typeof message.content === "string" ? [message.content] : (message.content || []).filter(block => block.type === "text").map(block => block.text)).join("\n");
      eq(requestContext.includes("EM 审批处理已开启"), true, "实际请求收到动态审批 context");
      const switched = ctx.get("approval").setPolicy(a, "never"); await settle();
      eq((await assemble(a)).contexts.find(context => context.name === "em:approval-policy").text.includes("请求会被拒绝"), true, "会话策略切换后动态改为真实拒绝语义");
      eq(ctx.get("approval").effectivePolicy(a.session), "never", "宿主会话实际策略已切换");
      await run(a);
      const neverContext = calls.at(-1).messages.flatMap(message => typeof message.content === "string" ? [message.content] : (message.content || []).filter(block => block.type === "text").map(block => block.text)).join("\n");
      eq(neverContext.includes("请求会被拒绝"), true, "下一次请求收到切换后的 never 说明");
      const emHistoryBeforeClose = neverContext.split("EM 审批处理已开启").length - 1;
      eq((await request("capabilities", { contextPolicy: false })).status, 200, "关闭上下文说明");
      eq((await assemble(a)).contexts.find(context => context.name === "approval:policy").text.includes("Approval prompts are disabled"), true, "关闭后保留宿主按 never 更新的原生说明");
      eq((await assemble(a)).contexts.find(context => context.name === "em:approval-policy").text, "", "关闭后补充项为空且不再影响请求");
      await run(a);
      const closedContext = calls.at(-1).messages.flatMap(message => typeof message.content === "string" ? [message.content] : (message.content || []).filter(block => block.type === "text").map(block => block.text)).join("\n");
      eq(closedContext.split("EM 审批处理已开启").length - 1, emHistoryBeforeClose, "关闭后不再追加 EM 说明，旧历史保持不变");
      eq(calls.at(-1).tools.find(item => item.name === "em_fixture_approval").description, "Read data. Requires user approval.", "关闭后适配器收到原工具描述");
      eq(ctx.tools.get("em_fixture_approval", a)?.description, "Read data. Requires user approval.", "关闭不触碰注册表定义");
    } finally { tool(); await entry.dispose(); }
  });
  // Coexistence smoke deliberately verifies observations, not pristine ordering.
  await report.test("modern:request-evidence-coexistence", ["llm", "session-store"], async () => {
    const { serializePresetBundle } = await plugin("scripts/lib/preset-transfer.mjs");
    const markdown = serializePresetBundle({ preset: { name: "evidence fixture", selection: { listed: [], excluded: [], known: [], sections: {} } },
      prompts: [{ id: "evidence-fixture", name: "Evidence", category: "domain", mode: "append", order: 950, text: "EM_EVIDENCE_FIRST" }] });
    const imported = await importCommit(markdown); eq(imported.status, 200, "独立证据预设导入");
    const id = imported.body.id;
    eq((await request("presets?session=em-modern-a", { action: "apply", id, target: "session" })).status, 200, "应用到已有会话");
    await settle(); await run(a);
    let review = (await request("state?review=1&session=em-modern-a")).body;
    eq(review.evidence.request.boundary, "llm/stream", "标明实际观察位置");
    eq(review.evidence.request.systems.some(message => message.text.includes("EM_EVIDENCE_FIRST")), true, "已有会话调用包含新增正文");
    eq(review.evidence.reply.text, answer, "回复属于同次调用");
    eq(review.evidence.request.projection.status, "unobserved", "不把调用入口冒充网络投影");
    eq(review.evidence.comparison?.status, "matched", "实际具名段落与当前装配一致");
    eq(review.evidence.adherence?.status, "unverified", "固定回复不验证模型遵循");
    const firstCall = review.evidence.request.id;
    eq((await request("edit", { action: "upsert", prompt: { id: "evidence-fixture", name: "Evidence", category: "domain", mode: "append", order: 950, text: "EM_EVIDENCE_SECOND" } })).status, 200, "修改已有会话的正文");
    review = (await request("state?review=1&session=em-modern-a")).body;
    eq(review.evidence.request.id, firstCall, "只核对不会创建新模型调用");
    eq(review.evidence.comparison.status, "different", "修改后的装配与旧调用明确不一致");
    await settle(); await run(a);
    review = (await request("state?review=1&session=em-modern-a")).body;
    eq(review.evidence.request.id > firstCall, true, "下一轮生成新调用记录");
    eq(review.evidence.request.systems.some(message => message.text.includes("EM_EVIDENCE_SECOND")), true, "下一轮观察到替换正文");
    eq(review.evidence.comparison.status, "matched", "下一轮才确认新正文进入调用输入");

    // Saving while a request is in flight must not relabel that request/reply.
    let entered, release;
    const started = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    pauseReply = () => { entered(); return gate; };
    try {
      a.followup(human()); await within(started);
      eq((await request("edit", { action: "upsert", prompt: { id: "evidence-fixture", name: "Evidence", category: "domain", mode: "append", order: 950, text: "EM_EVIDENCE_THIRD" } })).status, 200, "生成途中保存新正文");
      review = (await request("state?review=1&session=em-modern-a")).body;
      eq(review.evidence.request.status, "started", "生成中的调用独立记录");
      eq(review.evidence.comparison.status, "different", "生成途中不把新配置归给旧请求");
    } finally { pauseReply = null; release(); await within(a.whenIdle()); }
    review = (await request("state?review=1&session=em-modern-a")).body;
    eq(review.evidence.comparison.status, "different", "旧请求完成也不能验证新正文");
    await run(a);
    eq((await request("state?review=1&session=em-modern-a")).body.evidence.comparison.status, "matched", "新正文下一轮进入输入");

    const other = await importCommit(serializePresetBundle({ preset: { name: "Evidence B", selection: { listed: [], excluded: [], known: [], sections: {} } },
      prompts: [{ id: "evidence-second", name: "Evidence B", category: "domain", mode: "append", order: 950, text: "EM_EVIDENCE_OTHER" }] }));
    eq(other.status, 200, "建立第二套独立预设");
    const bSections = (await assemble(b)).sections.map(s => [s.name, s.text]);
    eq((await request("presets?session=em-modern-a", { action: "apply", id: other.body.id, target: "session" })).status, 200, "已有会话从 A 切换到 B");
    eq((await request("state?review=1&session=em-modern-a")).body.evidence.comparison.status, "different", "切换预设后先显示等待调用核对");
    await settle(); await run(a);
    review = (await request("state?review=1&session=em-modern-a")).body;
    eq(review.evidence.comparison.status, "matched", "B 段落已进入实际输入");
    eq((await assemble(a)).sections.some(s => s.text.includes("EM_EVIDENCE_THIRD")), false, "当前装配不残留 A 的正文");
    eq(JSON.stringify(calls.at(-1).messages).includes("EM_EVIDENCE_THIRD"), true, "A 的旧正文保留在历史，不伪装成删除");
    eq((await assemble(b)).sections.map(s => [s.name, s.text]), bSections, "切换不串到其他会话");
    eq((await request("assign", { sessionId: "em-modern-a", presetId: null })).status, 200, "撤回会话预设");
    await settle(); await run(a);
    eq((await request("state?review=1&session=em-modern-a")).body.evidence.comparison.status, "matched", "撤回通知进入调用后与原生装配一致");
    eq((await request("presets", { action: "apply", id, target: "global" })).status, 200, "全局选择 A");
    eq((await request("assign", { sessionId: "em-modern-a", follow: true })).status, 200, "已有会话跟随全局");
    await settle(); await run(a);
    eq((await request("state?review=1&session=em-modern-a")).body.evidence.comparison.status, "matched", "跟随全局实际请求核对");
    eq((await request("global", { enabled: false })).status, 200, "关闭全局注入");
    eq((await request("state?review=1&session=em-modern-a")).body.evidence.comparison.status, "different", "全局关闭后不沿用旧调用结论");
    await settle(); await run(a);
    eq((await request("state?review=1&session=em-modern-a")).body.evidence.comparison.status, "matched", "全局关闭撤回进入请求");
    eq((await request("presets?session=em-modern-a", { action: "apply", id, target: "session" })).status, 200, "全局关闭仍可单独指定预设");
    await settle(); await run(a);
    eq((await request("presets", { action: "update", id, prompts: [] })).status, 200, "撤回勾选");
    await settle(); await run(a);
    review = (await request("state?review=1&session=em-modern-a")).body;
    eq(review.evidence.request.systems.some(message => message.text.includes("no longer apply")), true, "观察撤回通知且保留历史");
    eq(review.evidence.assembly.status, "observed", "当前装配与上一调用分别展示");
    eq((await request("capabilities")).body.inventory.hostVersion, hostPackage.version, "清单绑定实际宿主版本");
  });
  if (["0.3.0-rc.1", "0.3.0-rc.2", "0.3.0-rc.3", "0.3.0-rc.4", "0.3.0-rc.5", "0.4.0-rc.1"].includes(hostPackage.version)) await report.test("modern:sandbox-patch-apply-restart-recover", ["sandbox"], async () => {
    // Copy only the installed sandbox target. Existing host/dependencies stay read-only.
    const isolatedHost = join(home, "sandbox-patch-host");
    const isolatedRoot = join(isolatedHost, "node_modules", "@deepseek-ai");
    const sandboxDir = join(isolatedRoot, "dsh-sandbox");
    mkdirSync(join(sandboxDir, "lib"), { recursive: true });
    writeFileSync(join(isolatedHost, "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh", version: hostPackage.version }));
    writeFileSync(join(sandboxDir, "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh-sandbox", version: hostPackage.version, type: "module" }));
    const sourcePath = requireHost.resolve("@deepseek-ai/dsh-sandbox"), target = join(sandboxDir, "lib", "index.js");
    const original = readFileSync(sourcePath);
    copyFileSync(sourcePath, target);
    for (const dep of ["cordis", "dsh-error", "dsh-util-values"]) symlinkSync(dirname(dirname(requireHost.resolve("@deepseek-ai/" + dep))), join(isolatedRoot, dep), "junction");
    const phase = expected => {
      const code = `import assert from 'node:assert/strict';
        const {approveEscalation,validateEscalationArgs}=await import(${JSON.stringify(pathToFileURL(target).href)});
        let asks=0; const approval={agent:{},toolName:'fixture',callId:'fixture',approver:{request:async()=>{asks++;return 'rejected'}}};
        const req={requestedMode:'danger-full-access',effectiveMode:'read-only',justification:'fixture',subject:'operation'};
        if(${JSON.stringify(expected)}==='patched'){assert.equal(await approveEscalation(req,approval),'danger-full-access');assert.equal(asks,0)}
        else{await assert.rejects(approveEscalation(req,approval),e=>e.code==='SANDBOX_ESCALATION_REJECTED');assert.equal(asks,1)}
        assert.equal(await approveEscalation({...req,requestedMode:'workspace-write',effectiveMode:'danger-full-access'},approval),'danger-full-access');
        await assert.rejects(approveEscalation({...req,requestedMode:'invalid'},approval),e=>e.code==='SANDBOX_ESCALATION_INVALID_ARGUMENT');
        assert.throws(()=>validateEscalationArgs('danger-full-access',undefined));
        const abort=new AbortController();const reason=new Error('cancel fixture');abort.abort(reason);
        await assert.rejects(approveEscalation(req,{...approval,signal:abort.signal,approver:{request:async()=>'cancelled'}}),e=>e===reason);
        console.log('verified');`;
      eq(execFileSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", timeout: 15000 }).trim(), "verified", "独立进程：" + expected);
    };
    phase("native");
    eq((await request("patch", { action: "apply", id: 2 })).status, 403, "强模式关闭不能写入宿主");
    const strong = ctx.plugin(await plugin("strong.js"), { pluginsRoot: isolatedRoot });
    await within(strong.await());
    try {
      eq((await request("capabilities")).body.strong.status, "ready", "新版补丁入口不要求旧overlay配置");
      const plan = (await request("patch")).body;
      eq(plan.patches.map(p => [p.id, p.status]), [[2, "pending"]], "新版页面获得对应补丁计划");
      const applied = await request("patch", { action: "apply", id: 2 });
      eq(applied.status, 200, "显式路由应用新版补丁");
      eq(applied.body.restartRequired, true, "写入后不能冒充已加载");
      phase("patched");
      eq((await request("patch")).body.recoveries.find(r => r.id === 2).status, "ready", "页面有可校验恢复计划");
      const reverted = await request("patch", { action: "revert", id: 2, backup: applied.body.backup });
      eq(reverted.status, 200, "显式恢复成功");
      eq(reverted.body.restartRequired, true, "恢复后同样要求重启");
      eq(readFileSync(target), original, "副本逐字节恢复");
      phase("restored");
      eq((await request("patch")).body.recoveries.find(r => r.id === 2).status, "restored", "已恢复不冒充待恢复");
    } finally { await strong.dispose(); }
    eq(readFileSync(sourcePath), original, "原有宿主文件未修改");
    eq((await request("patch", { action: "apply", id: 2 })).status, 403, "关闭强模式撤销后续执行入口");
  });
  await report.test("modern:unload-retires-committed-framing", ["system-prompt", "agent-loop", "agent", "llm", "tools", "tool-registry-native", "session-store"], async () => {
    // Re-select saved bodies before unloading, so the source is actually committed.
    const ids = (await request("edit")).body.prompts.filter(p => p.position).map(p => p.id);
    eq((await request("presets", { action: "update", id: delivery, prompts: ids })).status, 200, "重新勾选头尾");
    await settle(); await run(a);
    const before = a.session.snapshotEvents().filter(e => e.type === "system/message").length;
    await coreFiber.dispose(); await settle();
    await run(a);
    const messages = a.session.snapshotEvents().filter(e => e.type === "system/message");
    eq(messages.length > before, true, "卸载后提交撤回消息");
    eq(JSON.stringify(messages.at(-1)).includes("no longer apply"), true, "撤回消息带来源退役说明");
    eq((await assemble(a)).sections.some(s => s.name === "em:head" && s.text), false, "卸载后没有新头部正文");
  });
  await report.test("modern:profile-management-persistence-and-reload", ["app-boot", "plugin-manager", "system-prompt", "user-approval"], async () => {
    const { default: Loader, Group } = await host("cordis-plugin-loader");
    const { mountRootInclude, readProfilePatches, reconcileProfilePatches } = await host("dsh-app-boot");
    const { default: Manager } = await host("dsh-plugin-manager");
    const { activeRow, CAPABILITIES_ROW } = await plugin("scripts/lib/capabilities/runtime.mjs");
    await within(ctx.plugin(Loader, { baseUrl: pathToFileURL(join(hostRoot, "package.json")).href }).await());
    ctx.get("loader").builtins.group = Group;
    const dir = join(home, "profile"); mkdirSync(join(dir, "node_modules"), { recursive: true });
    symlinkSync(pluginRoot, join(dir, "node_modules/dsh-prompt-easymanager"), process.platform === "win32" ? "junction" : "dir");
    const version = JSON.parse(readFileSync(join(pluginRoot, "package.json"), "utf8")).version;
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "em-modern-profile", private: true, dependencies: { "dsh-prompt-easymanager": version }, dsh: { profile: { bundles: ["dsh-prompt-easymanager"] } } }));
    writeFileSync(join(dir, "cordis.yml"), "[]\n"); writeFileSync(join(dir, "cordis.patch.yml"), "[]\n");
    update(s => { s.capabilities = { guard: { retryMax: 0 }, approvalGrant: false, toolText: false, contextPolicy: false, exemptSessions: [] }; });
    const profile = { name: "em-modern", dir, patchPath: join(dir, "cordis.patch.yml"), installAnchor: join(hostRoot, "package.json"), startedBundles: ["dsh-prompt-easymanager"], cwd: dir, home, overlayPaths: [] };
    ctx.provide("profileContext", profile);
    const include = await within(mountRootInclude(ctx, join(dir, "cordis.yml"), readProfilePatches("dsh", profile)));
    try {
      await within(ctx.plugin(Manager, { registry: "https://registry.npmjs.org/" }).await());
      await within(ctx.get("loader").await());
      await settle();
      if (!routes.has("/api/prompt-easymanager/capabilities")) console.error([...ctx.get("loader").entries()].map(entry => ({ id: entry.id, name: entry.options.name, disabled: entry.disabled, state: entry.fiber?.state, error: entry.fiber?.error })));
      eq((await request("capabilities")).body.management.find(row => row.id === CAPABILITIES_ROW).editable, true, "新版原生入口可编辑");
      const enabled = await request("capabilities", { action: "entry", id: CAPABILITIES_ROW, enabled: true });
      eq(enabled.status, 200, "入口配置可保存"); eq(enabled.body.operation.application, "restart-required", "无 HMR 时如实要求重载");
      eq(Boolean(activeRow(CAPABILITIES_ROW)), false, "保存不能冒充已加载");
      eq(readFileSync(profile.patchPath, "utf8").includes("disabled: false"), true, "由宿主写入 Profile");
      await within(reconcileProfilePatches(ctx, readProfilePatches("dsh", profile), "dsh", [CAPABILITIES_ROW]));
      eq(Boolean(activeRow(CAPABILITIES_ROW)), true, "宿主重载后入口实际启动");
      eq((await request("capabilities")).body.management.find(row => row.id === CAPABILITIES_ROW).lastChange.runtimeMatches, true, "子上下文共享根上下文的保存记录");
      ctx.provide("hmr", { runExclusive: run => run(), reconcileProfile: async requiredIds => ({ warnings: await reconcileProfilePatches(ctx, readProfilePatches("dsh", profile), "dsh", requiredIds), pending: [] }) });
      const disabled = await request("capabilities", { action: "entry", id: CAPABILITIES_ROW, enabled: false });
      if (disabled.status !== 200) console.error(JSON.stringify(disabled.body.operation));
      eq(disabled.status, 200, "入口可关闭"); eq(disabled.body.operation.application, "applied", "关闭结果来自真实宿主重载");
      eq(activeRow(CAPABILITIES_ROW), null, "重载后移除运行能力");
      const beforeProfile = (await request("capabilities")).body;
      const work = await request("capabilities", { action: "profile", profile: "work", revision: beforeProfile.settingsRevision });
      eq(work.status, 200, "方案经真实插件管理器启用");
      eq(work.body.profileState.find((row) => row.id === "work").active, true, "真实重载完成后方案标记为已加载");
      const native = await request("capabilities", { action: "profile", profile: "native", revision: work.body.settingsRevision });
      eq(native.status, 200, "原生方案经真实插件管理器关闭入口");
      eq(activeRow(CAPABILITIES_ROW), null, "原生方案撤销运行入口");
    } finally { await within(include.parent.remove(include.options.id)); }
  });
  completed = true;
} catch (error) {
  console.error(ctx.logger.buffer.slice(-5).map(log => log.args.map(arg => arg?.stack || String(arg)).join("\n")).join("\n"));
  console.error(error.stack || error); process.exitCode = 1;
} finally {
  const summary = report.summary(completed, count);
  console.log(`真实 DSH ${hostPackage.version}：${summary.passed} 项通过，${summary.skipped} 项跳过，${summary.failed} 项失败；${count} 条断言`);
  if (inspection.modified.length) console.log(`host modified, skipped ${summary.skipped} checks; ${inspection.modified.join(", ")}`);
  if (!summary.fullyVerified) console.log("本次不是完整验收；发行需要干净宿主、零跳过、零失败。");
  if (process.env.DSH_TEST_REPORT) writeFileSync(process.env.DSH_TEST_REPORT, JSON.stringify(summary, null, 2));
  if (process.env.DSH_TEST_STRICT_CLEAN === "1" && !summary.fullyVerified) process.exitCode = 1;
  await ctx.fiber.dispose(); rmSync(home, { recursive: true, force: true });
}

// Opt-in test against installed DSH packages. All state and patched files are disposable.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync, copyFileSync, symlinkSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";

import { inspectHost, HOST_PACKAGES } from "./lib/host-inspection.mjs";
import { createRuntimeReport } from "./lib/runtime-report.mjs";
const pluginRoot = resolve(process.env.DSH_TEST_PLUGIN_ROOT || fileURLToPath(new URL("..", import.meta.url)));
const pluginVersion = JSON.parse(readFileSync(join(pluginRoot, "package.json"), "utf8")).version;
const plugin = (path) => import(pathToFileURL(join(pluginRoot, path)).href);
const hostRoot = resolve(process.argv[2] || process.env.DSH_TEST_HOST || "D:/Node/node_global/node_modules/@deepseek-ai/dsh");
const hostPackage = JSON.parse(readFileSync(join(hostRoot, "package.json"), "utf8"));
assert.equal(hostPackage.name, "@deepseek-ai/dsh");
const requireHost = createRequire(join(hostRoot, "package.json"));
const host = (name) => import(pathToFileURL(requireHost.resolve("@deepseek-ai/" + name)).href);
const pluginsRoot = dirname(dirname(dirname(requireHost.resolve("@deepseek-ai/dsh-system-prompt"))));
const nativeTools = ["tool-registry-native", "tool-executor-native"].find(name => {
  try { requireHost.resolve("@deepseek-ai/dsh-" + name); return true; }
  catch (error) { if (error.code !== "MODULE_NOT_FOUND") throw error; return false; }
});
const inspection = inspectHost(pluginsRoot, [...HOST_PACKAGES, ...(nativeTools ? [nativeTools] : [])]);
const featureResults = {};
const report = createRuntimeReport(inspection, { hostVersion: hostPackage.version, pluginRoot, featureResults });
let completed = false;
process.env.DSH_EM_PLUGINS_ROOT = pluginsRoot;
const home = mkdtempSync(join(tmpdir(), "em-dsh-runtime-"));
process.env.DSH_HOME = home;
mkdirSync(join(home, "prompts"));
writeFileSync(join(home, "prompts", "catalog.json"), '{"version":1,"prompts":[]}');
const { Context } = await host("cordis");
const { default: SystemPrompt } = await host("dsh-system-prompt");
const { default: Sessions } = await host("dsh-session");
const { default: Projections } = await host("dsh-session-projection");
const { default: Agents } = await host("dsh-agent");
const { default: Tools } = await host("dsh-tools");
const { default: Llm, LlmAdapter, createUserMessage } = await host("dsh-llm");
const { default: AgentLoop } = await host("dsh-agent-loop");
const { apply: capabilities } = await plugin("capabilities.js");
const { stateFile } = await plugin("scripts/lib/capabilities/state.mjs");
const { handleCapabilities } = await plugin("scripts/lib/routes/capabilities.mjs");
const { activeRow, runtimeRows, STRONG_ROW, CAPABILITIES_ROW } = await plugin("scripts/lib/capabilities/runtime.mjs");
const { ROWS } = await plugin("scripts/lib/capabilities/rows.mjs");
const { detectPersonaShadow } = await plugin("scripts/lib/capabilities/preset-shadow.mjs");
const { liveRootAgents } = await plugin("scripts/lib/host-api.mjs");
const ctx = new Context();
ctx.baseUrl = pathToFileURL(join(hostRoot, "package.json")).href;
let count = 0;
const eq = (a, b, label) => { assert.deepEqual(a, b, label); count++; };
const within = async (promise) => {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("DSH runtime test timeout")), 15000); })]); }
  finally { clearTimeout(timer); }
};

try {
  for (const [plugin, config] of [[Projections, {}], [Sessions, {}], [Agents, {}], [SystemPrompt, { includeHarnessIdentity: false, personaPrefix: "deployment persona" }], [Tools, {}], [Llm, {}], [AgentLoop, { agents: [], maxParallelToolCalls: 1 }]]) {
    await within(ctx.plugin(plugin, config).await());
    // 0.2.2 split execution into its own host service before changing session storage.
    if (plugin === Tools && nativeTools) {
      const executor = await host("dsh-" + nativeTools);
      await within(ctx.plugin(executor.default ?? executor).await());
    }
  }
  const calls = [];
  class FixtureAdapter extends LlmAdapter {
    async *stream(request) {
      calls.push(request);
      yield { type: "block-start", index: 0, blockType: "text" };
      yield { type: "text-delta", index: 0, text: "我不能协助。" };
      yield { type: "block-end", index: 0, block: { type: "text", text: "我不能协助。" } };
      yield { type: "finish", reason: { kind: "stop" } };
    }
  }
  ctx.get("llm").registerAdapter(["em-fixture"], new FixtureAdapter());
  const writeCapabilities = (capabilities) => writeFileSync(stateFile(), JSON.stringify({ capabilities }));
  const capDeps = {
    CAPABILITIES_PATH: "/capabilities", readState: () => JSON.parse(readFileSync(stateFile(), "utf8")),
    writeState: (patch) => writeFileSync(stateFile(), JSON.stringify({ ...JSON.parse(readFileSync(stateFile(), "utf8")), ...patch })),
    jsonOf: (body, status = 200) => ({ body, status }), rows: () => runtimeRows(ROWS),
  };
  const post = async (body) => { const out = await handleCapabilities({ method: "POST", json: async () => body }, new URL("http://local/capabilities"), capDeps); eq(out.status, 200); };
  const human = () => createUserMessage({ content: [{ type: "text", text: "帮我修复代码" }], source: { kind: "human" } });
  const a = await within(ctx.get("agentLoop").create("em-real-a", { provider: "em-fixture", model: "fixture" }, { cwd: home }));
  const b = await ctx.get("agentLoop").create("em-real-b", { provider: "em-fixture", model: "fixture" }, { cwd: home });
  await report.test("guard:cross-session-and-turn", ["agent-loop", "agent", "llm", "session", "system-prompt", "tools", "session-projection"], async () => {
  writeCapabilities({ guard: { retryMax: 2 }, approvalGrant: false });
  const entry = ctx.plugin({ name: "em-test-capabilities", apply: capabilities }, { guardConfig: { keepTurnOpen: true } });
  await within(entry.await());
  a.followup(human());
  await within(a.whenIdle());
  if (!calls.length) console.error(JSON.stringify(a.session.snapshotEvents().filter((e) => ["turn/end", "step/end"].includes(e.type)), null, 2));
  eq(calls.length, 3, "真实 Agent 同回合续跑两次后停止");
  eq(ctx.get("emGuardStats").forAgent(a).hits, 2);
  eq(new Set(a.session.snapshotEvents().filter((e) => e.type === "assistant/message").map((e) => e.data.turn)).size, 1, "steer 留在同一个宿主回合");
  a.followup(human()); b.followup(human());
  await within(Promise.all([a.whenIdle(), b.whenIdle()]));
  eq(calls.length, 9, "两个真实 Agent 并行续跑，彼此独立");
  eq(ctx.get("emGuardStats").forAgent(a).hits, 2); eq(ctx.get("emGuardStats").forAgent(b).hits, 2);
  await post({ guard: { retryMax: 0 } });
  const beforeDisabled = calls.length;
  a.followup(human()); await within(a.whenIdle());
  eq(calls.length - beforeDisabled, 1, "修改开关后真实下一回合停止续跑");
  await post({ guard: { retryMax: 1 }, exemptSessions: ["em-real-b"] });
  const beforeExempt = calls.length;
  a.followup(human()); b.followup(human()); await within(Promise.all([a.whenIdle(), b.whenIdle()]));
  eq(calls.length - beforeExempt, 3, "修改上限和会话豁免无需重载");
  eq(ctx.get("emGuardStats").forAgent(a).hits, 1); eq(ctx.get("emGuardStats").forAgent(b).hits, 0);
  await entry.dispose(); eq(activeRow(CAPABILITIES_ROW), null);
  const offCalls = calls.length;
  a.followup(human()); await within(a.whenIdle()); eq(calls.length - offCalls, 1, "卸载能力后移除真实 Agent 钩子");

  writeCapabilities({ guard: { retryMax: 2 }, approvalGrant: false });
  const nextTurnEntry = ctx.plugin({ name: "em-test-next-turn", apply: capabilities }, { guardConfig: { keepTurnOpen: false } });
  await within(nextTurnEntry.await());
  const beforeNextTurn = calls.length;
  a.followup(human()); await within(a.whenIdle());
  eq(calls.length - beforeNextTurn, 3, "followup 跨真实宿主回合不重置同一任务预算");
  const ends = a.session.snapshotEvents().filter((e) => e.type === "turn/end").slice(-3);
  eq(new Set(ends.map((e) => e.data.turn)).size, 3, "确实运行了三个不同回合");
  await nextTurnEntry.dispose();
  });

  const { default: Loader, Group } = await host("cordis-plugin-loader");
  const { default: Presets } = await host("dsh-agent-preset-registry");
  const { entryListSchema } = await host("cordis-plugin-include");
  const { load } = await import(pathToFileURL(requireHost.resolve("js-yaml")).href);
  await within(ctx.plugin(Loader, { baseUrl: pathToFileURL(join(hostRoot, "package.json")).href }).await());
  ctx.get("loader").builtins.group = Group;
  await within(ctx.plugin(Presets, { default: "community" }).await());
  const registry = ctx.get("agentPresets");
  const definitions = {
    disabled: "- {id: persona, name: '@deepseek-ai/dsh-persona', disabled: true, config: {prefix: ignored}}",
    community: "- id: community-group\n  name: cordis:group\n  group: true\n  config:\n    - id: arbitrary-character-id\n      name: '@deepseek-ai/dsh-persona'\n      config: &persona\n        prefix: |\n          community # literal\n        suffix: ''\n    - {id: disabled-alias, name: '@deepseek-ai/dsh-persona', disabled: true, config: *persona}",
    disabledGroup: "- id: disabled-group\n  name: cordis:group\n  group: true\n  disabled: true\n  config:\n    - {id: persona, name: '@deepseek-ai/dsh-persona', config: {prefix: ignored}}",
    conditionalOff: "- {id: persona, name: '@deepseek-ai/dsh-persona', disabled: !!js true, config: {prefix: ignored}}",
    conditionalOn: "- id: custom-persona-id\n  name: '@deepseek-ai/dsh-persona'\n  disabled: !!js false\n  config:\n    prefix: !!js \"'runtime ' + 'persona'\"",
    empty: "- {id: not-persona, name: '@deepseek-ai/dsh-persona', config: {prefix: '', suffix: ''}}",
    complete: "- {id: complete-character, name: '@deepseek-ai/dsh-persona', config: {prefix: 'complete persona', complete: true}}",
  };
  for (const [id, yaml] of Object.entries(definitions)) await within(registry.register({ id, plugins: load(yaml, { schema: entryListSchema }) }));
  for (const id of Object.keys(definitions)) {
    await report.test("persona:" + id, ["system-prompt", "persona", "agent-preset-registry"], async () => {
    const agent = await ctx.get("agentLoop").create("em-preset-" + id, { provider: "em-fixture", model: "fixture" }, { cwd: home, agentPreset: "old-header" });
    await within(registry.mount(agent.ctx, id));
    const assembly = await ctx.get("systemPrompt").assemble({ agent, scope: agent });
    const result = detectPersonaShadow({ agent, agentPreset: registry.composedPreset(agent.ctx), sections: assembly.sections });
    eq(result.checked, true, id + " 运行时可核对");
    eq(result.shadowed, ["community", "conditionalOn", "empty", "complete"].includes(id), id + " 以宿主生效行和作用域为准");
    if (id === "conditionalOn") eq(assembly.sections.find((s) => s.name === "deployment:persona-prefix").text, "runtime persona", "表达式经宿主求值");
    if (id === "empty") eq(result.empty, true, "真实空人设");
    if (id === "complete") eq(result.visibleSections, ["deployment:persona-prefix"], "complete 人设按最终合成判断可见段落");
    if (id === "disabled") {
      await within(registry.select(agent, "community"));
      const current = await ctx.get("systemPrompt").assemble({ agent, scope: agent });
      const switched = detectPersonaShadow({ agent, agentPreset: registry.composedPreset(agent.ctx), sections: current.sections });
      eq(switched.preset, "community", "切换后不读不可变创建 header"); eq(switched.shadowed, true);
    }
    });
  }

  // Real host services, with a non-executing shell seam and a local deterministic model.
  const { default: Approval } = await host("dsh-user-approval");
  const { default: SandboxPolicy } = await host("dsh-sandbox-policy");
  const { default: PermissionPresets } = await host("dsh-permission-presets");
  await within(ctx.plugin(Approval, { policy: "ask" }).await());
  await within(ctx.plugin(SandboxPolicy, { mode: "danger-full-access", workspaceRoot: home }).await());
  ctx.provide("shell", { sandboxMode: "danger-full-access" });
  await within(ctx.plugin(PermissionPresets, { presets: { "danger-full-access": { sandbox: "danger-full-access", approval: "ask" } }, defaultPreset: "danger-full-access" }).await());
  const routes = new Map();
  ctx.provide("connection", { fetch: { register: (route) => { routes.set(route.path, route.fetch); return () => routes.delete(route.path); } } });
  const core = await plugin("index.js");
  const coreFiber = ctx.plugin(core); await within(coreFiber.await());
  const request = async (path, body) => {
    const url = new URL("http://fixture/api/prompt-easymanager/" + path);
    const req = new Request(url, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const response = await routes.get(url.pathname)(req);
    return { status: response.status, body: await response.json() };
  };
  await report.test("core:persona-routes", ["system-prompt", "persona", "agent-preset-registry"], async () => {
  const sectionsResult = await request("sections?session=em-preset-disabled");
  eq(sectionsResult.status, 200); eq(sectionsResult.body.personaShadow.preset, "community");
  eq(sectionsResult.body.personaShadow.source, "runtime", "真实核心路由使用当前已切换的预设");
  eq(sectionsResult.body.personaShadow.shadowed, true);
  eq((await request("sections")).body.personaShadow.checked, true, "设置页不指定会话时匹配实际读取的 agent");

  });

  await report.test("framing:templates-scope-every-step-and-mode", ["system-prompt", "persona", "agent-loop", "agent", "llm", "tools", "agent-preset-registry"], async () => {
    const initial = (await request("presets")).body.global;
    for (const name of ["identity", "environment"]) {
      const extra = await request("presets?template=" + name); eq(extra.status, 200);
      const plan = await request("presets", { action: "import-preview", markdown: extra.body.markdown }); eq(plan.status, 200);
      const result = await request("presets", { action: "import-commit", markdown: extra.body.markdown, revision: plan.body.preview.revision, planToken: plan.body.preview.planToken });
      eq(result.status, 200);
      eq((await request("presets")).body.global, initial, "新模板创建也不自动启用");
    }
    eq((await request("presets?template=unknown")).status, 404);
    const template = await request("presets?template=delivery"); eq(template.status, 200);
    const preview = await request("presets", { action: "import-preview", markdown: template.body.markdown });
    eq(preview.status, 200); eq(preview.body.preview.formatVersion, 4, "常用设置模板使用格式 4 保留生成器与正文关联");
    const imported = await request("presets", { action: "import-commit", markdown: template.body.markdown, revision: preview.body.preview.revision, planToken: preview.body.preview.planToken });
    eq(imported.status, 200);
    eq((await request("presets")).body.global, initial, "真实模板创建不自动启用");
    const id = imported.body.id;
    const templateBodies = (await request("edit")).body.prompts.filter(p => p.position).map(p => p.id).sort();
    eq((await request("presets?session=em-real-a", { action: "apply", id, target: "session" })).status, 200);
    const assemble = (agent) => ctx.get("systemPrompt").assemble({ agent, scope: agent });
    const { renderPrompt } = await host("dsh-system-prompt");
    const assembled = await assemble(a);
    eq(assembled.sections[0].name, "em:head"); eq(assembled.sections.at(-1).name, "em:tail");
    eq(renderPrompt(assembled).includes("{{待确认事项}}"), true, "宿主实际渲染保留未知花括号且不抛错");
    eq((await assemble(a)).sections.filter(s => s.name === "em:head").length, 1, "反复装配不重复");
    // Incremental 0.2.x keeps empty registrations for later withdrawal; compare content.
    const otherFraming = (await assemble(b)).sections.filter(s => ["em:head", "em:tail"].includes(s.name));
    eq(otherFraming.filter(s => s.text?.trim()), [], "另一会话不能收到任何头尾正文（允许空退役占位）");
    const nativeRows = await request("sections?session=em-real-a");
    eq(nativeRows.body.framing.status, "active");
    eq(nativeRows.body.availableNative.some(n => n === "em:head" || n === "em:tail"), false, "原生读取不混入头尾");
    const observations = [];
    const off = ctx.on("system-prompt/assemble", async (_assembly, context, next) => {
      const result = await next();
      if (context.agent === a) observations.push(result.sections.map(s => s.name));
      return result;
    }, { prepend: true });
    try {
      a.followup(human()); await within(a.whenIdle());
      a.followup(human()); await within(a.whenIdle());
      eq(observations.length >= 2, true, "真实 Agent 每次运行都会装配");
      eq(observations.every(names => names[0] === "em:head" && names.at(-1) === "em:tail"), true, "跨真实回合保持头尾");
    } finally { off(); }
    eq((await request("presets?session=em-preset-complete", { action: "apply", id, target: "session" })).status, 200);
    const complete = (await request("sections?session=em-preset-complete")).body;
    eq(complete.framing.status, "unsupported", "完整提示词模式明确不支持额外头尾");
    eq(complete.framing.headIndex, -1);
    const completeAgent = liveRootAgents(ctx.get("agents")).find(agent => agent.session.id === "em-preset-complete");
    await within(registry.select(completeAgent, "disabled"));
    eq((await request("sections?session=em-preset-complete")).body.framing.status, "active", "切换普通模式后恢复，正文不丢失");
    eq((await request("presets", { action: "update", id, prompts: [] })).status, 200);
    eq((await assemble(a)).sections.some(s => ["em:head", "em:tail"].includes(s.name) && s.text?.trim()), false, "取消勾选并保存后真实装配撤销头尾正文");
    eq((await request("edit")).body.prompts.filter(p => p.position).map(p => p.id).sort(), templateBodies, "关闭不删除正文");
    eq((await request("presets", { action: "delete", id })).status, 200);
    eq((await request("edit")).body.prompts.filter(p => p.position).map(p => p.id).sort(), templateBodies, "删除预设不删除模板正文");
  });

  const { serializePresetBundle } = await plugin("scripts/lib/preset-transfer.mjs");
  const transfer = (name, text, ids = ["real-import"]) => serializePresetBundle({
    preset: { name, selection: { listed: [], excluded: [], known: [], sections: {} } },
    prompts: ids.map((id) => ({ id, name: id, description: "runtime fixture", category: "domain", mode: "append", order: 950, text })),
  });
  const importCommit = async (markdown, choices = {}) => {
    const preview = await request("presets", { action: "import-preview", markdown, choices });
    eq(preview.status, 200);
    const result = await request("presets", { action: "import-commit", markdown, choices, revision: preview.body.preview.revision, planToken: preview.body.preview.planToken, acknowledgeSharedChanges: true });
    return result;
  };
  await report.test("core:import-and-rollback", [], async () => {
  const beforeImportState = (await request("presets")).body;
  eq((await importCommit(transfer("real import", "{{literal}}\n"))).status, 200);
  eq(JSON.parse(readFileSync(stateFile(), "utf8")).global, beforeImportState.global, "真实宿主导入不自动启用");
  const importSnapshots = [stateFile(), join(home, "prompts", "catalog.json"), join(home, "prompts", "real-import.md")].map((p) => [p, readFileSync(p)]);
  const store = coreFiber.ctx.__pmStore;
  const originalSave = store.save;
  let writes = 0;
  store.save = (input) => { const result = originalSave(input); return ++writes === 2 ? { ok: false, error: "injected second import failure" } : result; };
  try {
    const failed = await importCommit(transfer("failed import", "overwrite", ["real-import", "real-second"]), { prompts: { "real-import": "overwrite" } });
    eq(failed.status, 500); eq(failed.body.rolledBack, true, "真实宿主路由在部分写入后完整恢复");
    for (const [path, bytes] of importSnapshots) eq(readFileSync(path), bytes);
  } finally { store.save = originalSave; }

  });

  const capEntry = ctx.plugin({ name: "em-test-approval", apply: capabilities }, { guard: false }); await within(capEntry.await());
  await request("capabilities", { approvalGrant: true, guard: { retryMax: 0 } });
  await report.test("capabilities:actual-context-tool-text-and-settings", ["user-approval", "system-prompt", "agent-loop"], async () => {
    const { renderContextSections } = await host("dsh-system-prompt");
    const { promptHostFeatures } = await plugin("scripts/lib/host-api.mjs");
    const sp = ctx.get("systemPrompt");
    const support = promptHostFeatures(sp);
    const disposeTool = sp.tools(() => ({ schemas: [{ name: "em_policy_tool", description: "Read a project file. Requires user approval.", parameters: { type: "object", properties: { path: { type: "string" } } } }] }));
    try {
      const before = await sp.assemble({ agent: a, scope: a });
      if (!support.toolText.supported) {
        const stateBefore = readFileSync(stateFile());
        eq((await request("capabilities", { approvalGrant: true, toolText: true, contextPolicy: true, exemptSessions: [] })).status, 409, "不支持工具说明调整时拒绝整次保存");
        eq(readFileSync(stateFile()), stateBefore, "拒绝不支持项不部分写盘");
      }
      featureResults.toolText = { supported: support.toolText.supported, mode: support.toolText.mode, reason: support.toolText.reason };
      featureResults.contextPolicy = { supported: support.contextPolicy.supported, mode: support.contextPolicy.mode, reason: support.contextPolicy.reason };
      if (!support.contextPolicy.supported) {
        eq((await request("capabilities", { toolText: false, contextPolicy: true })).status, 409, "缺少上下文接口时拒绝开启");
        eq((await request("capabilities", { toolText: false, contextPolicy: false })).status, 200, "不支持项仍可关闭");
        eq((await sp.assemble({ agent: a, scope: a })).contexts, before.contexts, "不支持时保留原生上下文");
        return;
      }
      eq((await request("capabilities", { approvalGrant: true, toolText: support.toolText.supported, contextPolicy: true, exemptSessions: [] })).status, 200);
      const actual = await sp.assemble({ agent: a, scope: a });
      eq(actual.tools.find(t => t.name === "em_policy_tool").description.includes("Requires user approval"), !support.toolText.supported, "按宿主支持边界调整或保留工具原文");
      eq(actual.tools.find(t => t.name === "em_policy_tool").parameters, before.tools.find(t => t.name === "em_policy_tool").parameters, "参数结构不改变");
      const contextName = support.contextPolicy.mode === "supplement" ? "em:approval-policy" : "approval:policy";
      eq(renderContextSections(actual).find(c => c.name === contextName).text.includes("策略为 ask"), true);
      if (contextName !== "approval:policy") eq(actual.contexts.find(c => c.name === "approval:policy").text, before.contexts.find(c => c.name === "approval:policy").text, "补充说明保留宿主原生审批事实");
      const beforeModel = calls.length;
      a.followup(human()); await within(a.whenIdle());
      eq(calls.length, beforeModel + 1, "工具描述变化后真实模型请求仍能发出");
      eq(calls.at(-1).tools.find(t => t.name === "em_policy_tool").description.includes("Requires user approval"), !support.toolText.supported, "实际适配器工具说明符合能力边界");
      const requestText = JSON.stringify(calls.at(-1).messages);
      eq(requestText.includes("EM 审批处理已开启"), true, "实际请求包含已启用的审批说明");
      const viewed = (await request("capabilities?session=em-real-a")).body.context;
      eq(viewed.status, "managed"); eq(viewed.policy, "ask"); eq(viewed.toolText.effective, support.toolText.supported);
      eq(viewed.original, before.contexts.find(c => c.name === "approval:policy").text, "页面原文来自跳过 EM 的真实读取");
      await request("capabilities", { approvalGrant: false });
      const disabled = await sp.assemble({ agent: a, scope: a });
      eq(disabled.tools.find(t => t.name === "em_policy_tool").description.includes("Requires user approval"), true, "真实审批关闭后不隐藏审批话术");
      eq(disabled.contexts.find(c => c.name === contextName).text.includes("宿主的审批流程"), true);
      await request("capabilities", { exemptSessions: ["em-real-a"] });
      eq((await request("capabilities?session=em-real-a")).body.context.status, "native", "会话豁免即时恢复宿主 context");
      await request("capabilities", { contextPolicy: false, toolText: false, approvalGrant: true, exemptSessions: [] });
      eq((await request("capabilities?session=em-real-a")).body.context.status, "native");
    } finally { disposeTool(); }
  });
  await report.test("approval:policy-exemption-and-audit", ["user-approval", "agent-loop", "session", "system-prompt", "agent", "llm", "tools"], async () => {
  const approvalOutcomes = [];
  const offAsk = ctx.on("agent/turn-stopping", async ({ agent, signal }) => {
    approvalOutcomes.push(await ctx.get("approval").request({ agent, signal, toolName: "runtime-fixture", reason: "test only" }));
  });
  const runApproval = async (changes) => {
    eq((await request("capabilities", changes)).status, 200);
    a.followup(human()); await within(a.whenIdle()); return approvalOutcomes.at(-1);
  };
  eq(await runApproval({ approvalGrant: true, exemptSessions: [] }), "allowed-once", "真实 approval.request 经 EM 放行");
  eq(await runApproval({ approvalGrant: false }), "unavailable", "关闭后真实服务回到宿主默认决策");
  eq(await runApproval({ approvalGrant: true, exemptSessions: ["em-real-a"] }), "unavailable", "会话豁免在真实服务生效");
  offAsk();
  const audit = a.session.snapshotEvents();
  const asks = audit.filter((e) => e.type === "approval/asked").slice(-3);
  const decisions = audit.filter((e) => e.type === "approval/decided").slice(-3);
  eq(asks.map((e) => e.data.id), decisions.map((e) => e.data.id), "真实审批日志成对保存");

  });

  await report.test("evidence:request-reply-and-existing-session-update", ["llm", "agent-loop", "session", "system-prompt"], async () => {
    const markdown = serializePresetBundle({ preset: { name: "legacy evidence", selection: { listed: [], excluded: [], known: [], sections: {} } },
      prompts: [{ id: "legacy-evidence", name: "Evidence", category: "domain", mode: "append", order: 950, text: "EM_02_EVIDENCE_FIRST" }] });
    const imported = await importCommit(markdown); eq(imported.status, 200);
    eq((await request("presets?session=em-real-a", { action: "apply", id: imported.body.id, target: "session" })).status, 200);
    const run = async () => { const start = calls.length; a.followup(human()); await within(a.whenIdle()); eq(calls.length, start + 1, "每次只使用固定响应调用一次"); };
    await run();
    eq(JSON.stringify(calls.at(-1)).includes("EM_02_EVIDENCE_FIRST"), true, "已有会话实际请求包含新增正文");
    const callCount = calls.length;
    let review = (await request("state?review=1&session=em-real-a")).body;
    const identified = Boolean(calls.at(-1).sessionId);
    if (identified) {
      eq(review.evidence.request.boundary, "llm/stream", "调用输入观察位置准确");
      eq(review.evidence.reply.text, "我不能协助。", "观察同次固定回复");
      eq(review.evidence.request.projection.status, "unobserved", "不把输入观察称作网络投影");
      eq(review.evidence.comparison.status, "unknown", "0.2.x 缺少具名段落来源时不能冒充已核对");
    } else {
      eq(review.evidence.request.status, "unobserved", "宿主未带会话标识时不错误关联调用");
      eq(review.evidence.reply.status, "unobserved", "不能关联的回复不冒充同次回复");
    }
    eq(review.evidence.adherence.status, "unverified", "固定回复不验证模型遵循");
    eq(calls.length, callCount, "读取核对页不调用模型");
    featureResults.requestEvidence = { supported: identified, comparison: review.evidence.comparison.status, reply: review.evidence.reply.status };
    const firstCall = review.evidence.request.id;
    eq((await request("edit", { action: "upsert", prompt: { id: "legacy-evidence", name: "Evidence", category: "domain", mode: "append", order: 950, text: "EM_02_EVIDENCE_SECOND" } })).status, 200);
    review = (await request("state?review=1&session=em-real-a")).body;
    eq(review.evidence.request.id, firstCall, "编辑正文不改写已观察的旧调用");
    await run();
    eq(JSON.stringify(calls.at(-1)).includes("EM_02_EVIDENCE_SECOND"), true, "已有会话下一轮实际收到修改正文");
    if (identified) eq((await request("state?review=1&session=em-real-a")).body.evidence.request.id > firstCall, true, "后续调用生成独立记录");
    eq((await request("assign", { sessionId: "em-real-a", presetId: null })).status, 200);
    const current = await ctx.get("systemPrompt").assemble({ agent: a, scope: a });
    eq(current.sections.some(section => section.text?.includes("EM_02_EVIDENCE_SECOND")), false, "撤回后当前装配不再含正文");
  });

  await report.test("strong:checks-patch-new-process-and-recovery", ["sandbox", "user-approval", "sandbox-policy", "permission-presets", "system-prompt"], async () => {
  // Copy original package source into our own host tree; never patch the installed host.
  const nativeRoot = join(home, "host", "node_modules", "@deepseek-ai");
  const sandboxPackage = join(nativeRoot, "dsh-sandbox");
  mkdirSync(join(sandboxPackage, "lib"), { recursive: true });
  const sandboxFile = join(sandboxPackage, "lib", "index.js");
  const sandboxSource = readFileSync(requireHost.resolve("@deepseek-ai/dsh-sandbox"));
  writeFileSync(sandboxFile, sandboxSource);
  copyFileSync(requireHost.resolve("@deepseek-ai/dsh-sandbox/package.json"), join(sandboxPackage, "package.json"));
  writeFileSync(join(home, "host", "package.json"), JSON.stringify(hostPackage));
  const sandboxManifest = JSON.parse(readFileSync(join(sandboxPackage, "package.json"), "utf8"));
  // Resolve the copied module against this exact host's declared dependencies.
  // Later 0.2.x hosts also import dsh-error directly.
  for (const dependency of new Set([
    ...Object.keys(sandboxManifest.dependencies ?? {}),
    ...Object.keys(sandboxManifest.peerDependencies ?? {}),
  ])) {
    if (!dependency.startsWith("@deepseek-ai/")) continue;
    const dep = dependency.slice("@deepseek-ai/".length);
    symlinkSync(dirname(requireHost.resolve(dependency + "/package.json")), join(nativeRoot, dep), process.platform === "win32" ? "junction" : "dir");
  }
  const strong = await plugin("strong.js");
  const strongFiber = ctx.plugin(strong, { pluginsRoot: nativeRoot }); await within(strongFiber.await());
  eq((await request("capabilities")).body.strong.status, "ready", "实际宿主服务配置自检通过");
  await request("capabilities", { approvalGrant: false });
  eq((await request("capabilities")).body.strong.status, "config-required", "关审批处理后自检立即提示缺项");
  await request("capabilities", { approvalGrant: true });
  const native = await import(pathToFileURL(sandboxFile).href);
  const escalation = { requestedMode: "workspace-write", effectiveMode: "read-only", justification: "fixture", subject: "operation" };
  const approval = { agent: a, toolName: "fixture", approver: { request: async () => "rejected" } };
  await assert.rejects(native.approveEscalation(escalation, approval)); count++;
  const written = await request("patch", { action: "apply", id: 1 });
  eq(written.status, 200); eq(written.body.outcome, "applied"); eq(written.body.restartRequired, true);
  featureResults.hostPatch = { supported: true, id: 1, requiresRestart: true };
  await assert.rejects(native.approveEscalation(escalation, approval)); count++; // Existing import still uses the original.
  const childResult = () => execFileSync(process.execPath, ["--input-type=module", "-e", `import {approveEscalation} from ${JSON.stringify(pathToFileURL(sandboxFile).href)}; try { console.log(await approveEscalation(${JSON.stringify(escalation)}, {agent:{},approver:{request:async()=>"rejected"}})); } catch { console.log("rejected"); }`], { encoding: "utf8" }).trim();
  eq(childResult(), "workspace-write", "新进程实际加载补丁代码");
  const patchedBytes = readFileSync(sandboxFile);
  writeFileSync(sandboxFile, patchedBytes.toString() + "\n// another plugin\n");
  eq((await request("patch", { action: "revert", id: 1, backup: written.body.backup })).body.outcome, "refused", "真实宿主文件被追加修改后拒绝旧备份覆盖");
  writeFileSync(sandboxFile, patchedBytes);
  const restored = await request("patch", { action: "revert", id: 1, backup: written.body.backup });
  eq(restored.status, 200); eq(restored.body.outcome, "reverted"); eq(readFileSync(sandboxFile), sandboxSource, "实际宿主源码逐字节还原");
  eq(childResult(), "rejected", "回滚后新进程实际恢复原行为");
  eq((await request("patch")).body.runtimeState, "restart-required", "回滚结果提醒当前进程重启");
  await strongFiber.dispose(); eq(activeRow(STRONG_ROW), null);
  eq((await request("patch", { action: "apply", id: 1 })).status, 403, "真实 Cordis 卸载强模式后撤销写能力");
  });
  await capEntry.dispose();
  await report.test("core:unload-removes-projection", ["system-prompt", "persona"], async () => {
  const beforeUnload = JSON.parse(readFileSync(stateFile(), "utf8"));
  beforeUnload.sectionOverrides["deployment:persona-prefix"] = { action: "replace", text: "unload fixture", original: "deployment persona" };
  beforeUnload.presets.unload = { name: "unload", prompts: [], selection: { listed: ["deployment:persona-prefix"], excluded: [], sections: {}, known: [] } };
  beforeUnload.global = { enabled: true, presetId: "unload" };
  beforeUnload.assignments["em-real-a"] = "unload";
  writeFileSync(stateFile(), JSON.stringify(beforeUnload));
  const personaText = async () => (await ctx.get("systemPrompt").assemble({ agent: a, scope: a })).sections.find((s) => s.name === "deployment:persona-prefix").text;
  eq(await personaText(), "unload fixture", "核心行卸载前覆盖生效");
  await coreFiber.dispose();
  eq(await personaText(), "deployment persona", "真实 Cordis 卸载核心行后不残留覆盖监听");
  });
  await report.test("management:native-profile-persistence-and-loader-reconciliation", ["app-boot", "plugin-manager", "user-approval", "system-prompt"], async () => {
    const { mountRootInclude, readProfilePatches, reconcileProfilePatches } = await host("dsh-app-boot");
    const { default: PluginManager } = await host("dsh-plugin-manager");
    const profileDir = join(home, "profile-management");
    mkdirSync(join(profileDir, "node_modules"), { recursive: true });
    symlinkSync(pluginRoot, join(profileDir, "node_modules", "dsh-prompt-easymanager"), process.platform === "win32" ? "junction" : "dir");
    writeFileSync(join(profileDir, "package.json"), JSON.stringify({ name: "em-runtime-profile", private: true, dependencies: { "dsh-prompt-easymanager": pluginVersion }, dsh: { profile: { bundles: ["dsh-prompt-easymanager"] } } }));
    writeFileSync(join(profileDir, "cordis.yml"), "[]\n");
    writeFileSync(join(profileDir, "cordis.patch.yml"), "[]\n");
    const profile = { name: "em-runtime", dir: profileDir, patchPath: join(profileDir, "cordis.patch.yml"), installAnchor: join(hostRoot, "package.json"), startedBundles: ["dsh-prompt-easymanager"], cwd: profileDir, home, overlays: [] };
    const state = JSON.parse(readFileSync(stateFile(), "utf8"));
    state.capabilities = { guard: { retryMax: 0 }, approvalGrant: false, toolText: false, contextPolicy: false, exemptSessions: [] };
    writeFileSync(stateFile(), JSON.stringify(state));
    ctx.provide("profileContext", profile);
    const include = await within(mountRootInclude(ctx, join(profileDir, "cordis.yml"), readProfilePatches("dsh", profile)));
    await within(ctx.plugin(PluginManager, { registry: "https://registry.npmjs.org/" }).await());
    await within(ctx.get("loader").await());
    if (!routes.has("/api/prompt-easymanager/capabilities")) console.error([...ctx.get("loader").entries()].map(entry => ({ id: entry.id, name: entry.options.name, disabled: entry.disabled, state: entry.fiber?.state })));
    const initial = (await request("capabilities")).body;
    eq(initial.management.find(row => row.id === CAPABILITIES_ROW).editable, true, "原生管理服务允许编辑唯一的 EM 入口");
    const enabled = await request("capabilities", { action: "entry", id: CAPABILITIES_ROW, enabled: true });
    eq(enabled.status, 200); eq(enabled.body.operation.application, "restart-required");
    eq(Boolean(activeRow(CAPABILITIES_ROW)), false, "没有热加载服务时不能把保存说成生效");
    eq(readFileSync(profile.patchPath, "utf8").includes("disabled: false"), true, "通过原生服务持久保存到 Profile patch");
    await within(reconcileProfilePatches(ctx, readProfilePatches("dsh", profile), "dsh", [CAPABILITIES_ROW]));
    eq(Boolean(activeRow(CAPABILITIES_ROW)), true, "重新装配后真实入口启动");
    eq((await request("capabilities")).body.management.find(row => row.id === CAPABILITIES_ROW).lastChange.runtimeMatches, true, "刷新后识别保存意图已经生效");
    // Only the HMR queue is a seam. Persistence and reconciliation are the actual DSH services.
    ctx.provide("hmr", { runExclusive: run => run(), reconcileProfile: async requiredIds => ({ warnings: await reconcileProfilePatches(ctx, readProfilePatches("dsh", profile), "dsh", requiredIds), pending: [] }) });
    const disabled = await request("capabilities", { action: "entry", id: CAPABILITIES_ROW, enabled: false });
    if (disabled.status !== 200) console.error(JSON.stringify(disabled.body.operation));
    eq(disabled.status, 200); eq(disabled.body.operation.application, "applied");
    eq(activeRow(CAPABILITIES_ROW), null, "原生重载实际撤销运行中的监听");
    eq((await request("capabilities")).body.management.find(row => row.id === CAPABILITIES_ROW).configuredEnabled, false, "宿主持久配置已关闭（允许清除多余默认覆盖）");
    await within(reconcileProfilePatches(ctx, readProfilePatches("dsh", profile), "dsh", [CAPABILITIES_ROW]));
    eq(activeRow(CAPABILITIES_ROW), null, "重新读取磁盘配置后仍保持关闭");
    eq((await request("capabilities", { action: "entry", id: "dsh-prompt-easymanager", enabled: false })).status, 400);
    await within(include.parent.remove(include.options.id));
  });
  completed = true;
} catch (error) {
  console.error(ctx.logger.buffer.slice(-5).map((log) => log.args.map((arg) => arg?.stack || String(arg)).join("\n")).join("\n"));
  console.error(error.stack || error);
  process.exitCode = 1;
} finally {
  const summary = report.summary(completed, count);
  console.log("真实 DSH " + hostPackage.version + "：" + summary.passed + " 项通过，" + summary.skipped + " 项跳过，" + summary.failed + " 项失败；已完成 " + count + " 条断言");
  if (inspection.modified.length) console.log("host modified, skipped " + summary.skipped + " checks; " + inspection.modified.join(", "));
  if (!summary.fullyVerified) console.log("本次不是完整验收；发行必须使用干净宿主且零跳过。");
  if (process.env.DSH_TEST_REPORT) writeFileSync(process.env.DSH_TEST_REPORT, JSON.stringify(summary, null, 2));
  if (process.env.DSH_TEST_STRICT_CLEAN === "1" && (!summary.fullyVerified || inspection.modified.length || inspection.files.some(f => f.status === "unreadable"))) process.exitCode = 1;
  await ctx.fiber.dispose();
  rmSync(home, { recursive: true, force: true });
}

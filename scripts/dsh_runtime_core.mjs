// Common core acceptance across the RC matrix; fixed model, isolated state, no Web server.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";
import { inspectHost } from "./lib/host-inspection.mjs";
import { createRuntimeReport } from "./lib/runtime-report.mjs";
import { createFixtureAgent } from "./dsh_runtime_helpers.mjs";

const hostRoot = resolve(process.argv[2] || process.env.DSH_TEST_HOST);
const pkg = JSON.parse(readFileSync(join(hostRoot, "package.json"), "utf8"));
assert.equal(pkg.name, "@deepseek-ai/dsh");
const requireHost = createRequire(join(hostRoot, "package.json"));
const host = name => import(pathToFileURL(requireHost.resolve("@deepseek-ai/" + name)).href);
const pluginRoot = resolve(process.env.DSH_TEST_PLUGIN_ROOT || fileURLToPath(new URL("..", import.meta.url)));
const plugin = name => import(pathToFileURL(join(pluginRoot, name)).href);
const installed = name => {
  try { requireHost.resolve("@deepseek-ai/dsh-" + name); return true; }
  catch (error) { if (error.code !== "MODULE_NOT_FOUND") throw error; return false; }
};
const modernStorage = installed("session-data-persisted");
const storage = modernStorage ? ["session-data-persisted", "session-projection", "session-store"] : ["session-projection", "session"];
// Native execution was separated before persisted session data was introduced.
const nativeTools = ["tool-registry-native", "tool-executor-native"].find(installed);
const modules = [...storage, "agent", "system-prompt", "tools", ...(nativeTools ? [nativeTools] : []), "llm", "agent-loop", ...(modernStorage ? ["user-approval"] : [])];
const pluginsRoot = dirname(dirname(dirname(requireHost.resolve("@deepseek-ai/dsh-system-prompt"))));
const inspection = inspectHost(pluginsRoot, modules);
const report = createRuntimeReport(inspection, { hostVersion: pkg.version, pluginRoot, scope: "core" });
const home = mkdtempSync(join(tmpdir(), "em-rc-core-"));
process.env.DSH_HOME = home;
process.env.DSH_EM_PLUGINS_ROOT = pluginsRoot;
mkdirSync(join(home, "prompts"));
writeFileSync(join(home, "prompts/catalog.json"), '{"version":1,"prompts":[]}');
const { Context } = await host("cordis");
const ctx = new Context();
ctx.baseUrl = pathToFileURL(join(hostRoot, "package.json")).href;
let count = 0, completed = false, core;
const eq = (a, b, label) => { assert.deepEqual(a, b, label); count++; };
const within = async promise => {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("RC core test timeout")), 20000); })]); }
  finally { clearTimeout(timer); }
};
const settle = async () => { await new Promise(setImmediate); await new Promise(setImmediate); };
try {
  for (const name of modules) {
    const mod = await host("dsh-" + name);
    const config = name === "system-prompt" ? { includeHarnessIdentity: true, personaPrefix: "RC native persona" }
      : name === "agent-loop" ? { maxParallelToolCalls: 1 } : {};
    await within(ctx.plugin(mod.default ?? mod, config).await());
  }
  const { LlmAdapter, createUserMessage } = await host("dsh-llm");
  const calls = [];
  class Fixture extends LlmAdapter {
    async *stream(request) {
      calls.push(structuredClone(request));
      yield { type: "block-start", index: 0, blockType: "text" };
      yield { type: "text-delta", index: 0, text: "fixture" };
      yield { type: "block-end", index: 0, block: { type: "text", text: "fixture" } };
      yield { type: "finish", reason: { kind: "stop" } };
    }
  }
  ctx.get("llm").registerAdapter(["em-fixture"], new Fixture());
  const create = id => within(createFixtureAgent(ctx, id, { provider: "em-fixture", model: "fixture" }, { cwd: home }));
  const a = await create("rc-core-a"), b = await create("rc-core-b");
  const routes = new Map();
  ctx.provide("connection", { fetch: { register: route => { routes.set(route.path, route.fetch); return () => routes.delete(route.path); } } });
  core = ctx.plugin(await plugin("index.js"));
  await within(core.await()); await settle();
  const request = async (path, body) => {
    const url = new URL("http://fixture/api/prompt-easymanager/" + path);
    const response = await routes.get(url.pathname)(new Request(url, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    return { status: response.status, body: response.headers.get("content-type")?.includes("application/json") ? await response.json() : await response.text() };
  };
  const assemble = agent => ctx.get("systemPrompt").assemble({ agent, scope: agent });
  const bodyOf = (assembly, name) => assembly.sections.find(row => row.name === name)?.text || "";
  const statePath = join(home, "dsh-prompt-easymanager-state.json");
  const update = fn => { const state = JSON.parse(readFileSync(statePath, "utf8")); fn(state); writeFileSync(statePath, JSON.stringify(state)); };
  let id;
  await report.test("core:routes-independent-rewrite-and-import", modules, async () => {
    eq((await request("state")).status, 200);
    const native = (await request("sections?session=rc-core-a")).body;
    eq(native.outcome, "ok", "启用前已有会话可读取：" + (native.error ?? "ok"));
    eq((await request("sections?session=rc-core-a", { action: "replace", name: "deployment:persona-prefix", text: "RC rewritten persona" })).status, 200, "无生效预设也可保存改写");
    eq(bodyOf(await assemble(a), "deployment:persona-prefix"), "RC native persona", "保存未应用不改变装配");
    const { serializePresetBundle } = await plugin("scripts/lib/preset-transfer.mjs");
    const markdown = serializePresetBundle({ preset: { name: "RC core fixture", selection: { listed: [], excluded: [], known: [], sections: {} } },
      prompts: ["ordinary", "head", "tail"].map((position, index) => ({ id: "rc-" + position, name: position, category: "domain", description: "", mode: "append", order: 950 + index,
        ...(position === "ordinary" ? {} : { position }), text: "RC " + position + " {{literal}}" })) });
    const before = (await request("presets")).body.global;
    const preview = await request("presets", { action: "import-preview", markdown }); eq(preview.status, 200);
    const imported = await request("presets", { action: "import-commit", markdown, revision: preview.body.preview.revision, planToken: preview.body.preview.planToken });
    eq(imported.status, 200); id = imported.body.id;
    update(state => { state.presets[id].selection.listed = ["deployment:persona-prefix"]; });
    eq((await request("presets")).body.global, before, "导入不自动应用");
    const exported = await request("presets?export=1&id=" + encodeURIComponent(id));
    eq(exported.status, 200, "组合可导出Markdown");
    eq(exported.body.includes("RC rewritten persona"), true, "导出包含勾选的改写正文");
    eq(exported.body.includes("RC ordinary {{literal}}"), true, "导出包含个人正文");
  });
  await report.test("core:session-scope-framing-and-next-turn", modules, async () => {
    eq((await request("presets?session=rc-core-a", { action: "apply", id, target: "session" })).status, 200);
    await settle();
    const assembled = await assemble(a);
    eq(assembled.sections[0].name, "em:head"); eq(assembled.sections.at(-1).name, "em:tail");
    eq(bodyOf(assembled, "em:head"), "RC head {{literal}}", "花括号按字面保留");
    eq(bodyOf(assembled, "prompt-manager:rc-ordinary"), "RC ordinary { {literal}}", "普通提示词沿用已声明的花括号转义");
    eq(bodyOf(assembled, "deployment:persona-prefix"), "RC rewritten persona");
    eq(bodyOf(await assemble(b), "em:head"), "", "会话分配不串到另一会话");
    for (let turn = 0; turn < 2; turn++) {
      const start = calls.length;
      a.followup(createUserMessage({ content: [{ type: "text", text: "fixture" }], source: { kind: "human" } }));
      await within(a.whenIdle()); eq(calls.length, start + 1, "固定响应适配器收到真实回合请求");
      const sent = JSON.stringify(calls.at(-1));
      for (const text of ["RC head {{literal}}", "RC tail {{literal}}", "RC ordinary { {literal}}", "RC rewritten persona"]) {
        eq(sent.includes(text), true, "模型请求含已应用正文：" + text);
      }
    }
    eq((await assemble(a)).sections.filter(row => row.name === "em:head").length, 1, "跨回合不重复登记");
  });
  if (modernStorage) await report.test("core:subagent-preset-inheritance", modules, async () => {
    eq((await request("sections?session=rc-core-a", { action: "replace", name: "harness:identity", text: "Fixture project assistant" })).status, 200);
    update(state => { state.presets[id].selection.listed.push("harness:identity"); });
    await request("reload", {});
    const child = await within(createFixtureAgent(ctx, "rc-core-child", { provider: "em-fixture", model: "fixture" },
      { cwd: home, origin: "subagent", delegationDepth: 1, parentSession: a.session.id }));
    await settle();
    const body = "RC ordinary { {literal}}";
    eq(bodyOf(await assemble(child), "prompt-manager:rc-ordinary"), body, "普通偏好继承父会话预设");
    eq(bodyOf(await assemble(child), "deployment:persona-prefix"), "RC rewritten persona", "子代理继承父预设的段落改写");
    eq(bodyOf(await assemble(child), "em:head"), "RC head {{literal}}", "子代理继承头部正文");
    eq(bodyOf(await assemble(child), "em:tail"), "RC tail {{literal}}", "子代理继承尾部正文");
    eq(bodyOf(await assemble(child), "harness:identity"), "Fixture project assistant", "已选用的宿主身份段改写也进入子代理");
    const grandchild = await within(createFixtureAgent(ctx, "rc-core-grandchild", { provider: "em-fixture", model: "fixture" },
      { cwd: home, origin: "subagent", delegationDepth: 2, parentSession: child.session.id }));
    await settle();
    eq(bodyOf(await assemble(grandchild), "deployment:persona-prefix"), "RC rewritten persona", "多层子代理继承同一段落选择");
    const completeOff = grandchild.ctx.systemPrompt.section({ name: "rc:child-complete", complete: true, order: 0, text: "Child complete mode", interpolate: false });
    eq((await assemble(grandchild)).sections.map(s => s.name), ["rc:child-complete"], "子代理自身完整提示词模式仍由宿主控制");
    completeOff();
    child.followup(createUserMessage({ content: [{ type: "text", text: "fixture" }], source: { kind: "human" } }));
    await within(child.whenIdle());
    eq(JSON.stringify(calls.at(-1)).includes(body), true, "子代理实际请求含追加偏好");
    for (const text of ["RC rewritten persona", "RC head {{literal}}", "RC tail {{literal}}"]) {
      eq(JSON.stringify(calls.at(-1)).includes(text), true, "子代理实际请求含继承预设正文：" + text);
    }
    eq(JSON.stringify(calls.at(-1)).includes("RC native persona"), false, "新建子代理首个请求不含被替换的原生段落");
    eq(JSON.stringify(calls.at(-1)).includes("You are an AI agent powered by DeepSeek Harness."), false, "新建子代理实际请求使用用户选择的身份正文");
    const childReview = (await request("state?review=1&session=" + child.session.id)).body;
    eq(childReview.presetId, id, "子代理直接核对报告继承父预设");
    eq(childReview.evidence.savedConfig.status, "unchanged", "子代理实际调用的配置指纹与继承来源一致");
    const forkData = await a.session.readonlyView().fork("rc-core-fork", {
      at: a.session.snapshotEvents().at(-1).seq,
      meta: { origin: "subagent", delegationDepth: 1, parentSession: a.session.id },
    });
    const { agent: forked } = await within(ctx.get("agents").createFromData(forkData, { agentOptions: { provider: "em-fixture", model: "fixture" } }));
    await settle();
    eq(forked.session.header.isSeeded, true, "使用官方继承历史的 fork 会话");
    eq((await assemble(forked)).sections.filter(s => s.name === "prompt-manager:rc-ordinary").length, 1, "fork 仅登记一份追加来源");
    eq(bodyOf(await assemble(forked), "deployment:persona-prefix"), "RC rewritten persona", "fork 当前装配继承改写，不清洗历史");
    eq((await assemble(forked)).sections.filter(s => s.name === "em:head").length, 1, "fork 头部来源不重复");
    const review = (await request("state?review=1")).body;
    eq(review.sessions.some(s => s.id === child.session.id), false, "子代理不混入普通会话选择器");
    eq((await request("assign", { sessionId: a.session.id, presetId: null })).status, 200);
    eq(bodyOf(await assemble(child), "prompt-manager:rc-ordinary"), "", "父会话关闭后撤回子代理追加偏好");
    eq(bodyOf(await assemble(forked), "prompt-manager:rc-ordinary"), "", "fork 同步撤回追加来源，历史不改写");
    eq(bodyOf(await assemble(child), "deployment:persona-prefix"), "RC native persona", "父停用后子代理恢复原生段落");
    eq(bodyOf(await assemble(child), "em:head"), "", "父停用后撤回头部");
    eq(bodyOf(await assemble(child), "em:tail"), "", "父停用后撤回尾部");
    eq(bodyOf(await assemble(grandchild), "deployment:persona-prefix"), "RC native persona", "多层子代理同时恢复原文");
    eq((await request("presets?session=rc-core-a", { action: "apply", id, target: "session" })).status, 200);
    eq((await assemble(child)).sections.filter(s => s.name === "prompt-manager:rc-ordinary").length, 1, "重新应用不重复追加");
    await core.dispose();
    eq(bodyOf(await assemble(child), "prompt-manager:rc-ordinary"), "", "插件卸载清理子代理追加偏好");
    core = ctx.plugin(await plugin("index.js")); await within(core.await()); await settle();
    eq(bodyOf(await assemble(child), "prompt-manager:rc-ordinary"), body, "热重载补登记已有子代理");
    eq(bodyOf(await assemble(child), "deployment:persona-prefix"), "RC rewritten persona", "热重载恢复子代理段落投影");
    eq(bodyOf(await assemble(child), "em:head"), "RC head {{literal}}", "热重载恢复头部");
    update(state => { state.presets[id].prompts = []; });
    await request("reload", {});
    eq(bodyOf(await assemble(child), "deployment:persona-prefix"), "RC rewritten persona", "仅段落改写的预设同样继承");
    eq(bodyOf(await assemble(child), "em:head"), "", "取消父预设头尾选择后同步撤回");
    update(state => { state.presets[id].selection.listed = []; state.presets[id].selection.excluded = ["deployment:persona-prefix"]; });
    await request("reload", {});
    eq((await assemble(child)).sections.some(s => s.name === "deployment:persona-prefix" && s.text), false, "父预设排除的段落不进入子代理当前装配");
    child.followup(createUserMessage({ content: [{ type: "text", text: "fixture" }], source: { kind: "human" } }));
    await within(child.whenIdle());
    eq(JSON.stringify(calls.at(-1)).includes("RC native persona"), false, "排除后实际请求不补入原生段落");
    update(state => { state.presets[id].selection.listed = ["deployment:persona-prefix"]; state.presets[id].selection.excluded = []; });
    await request("reload", {});
  });
  if (modernStorage) await report.test("core:subagent-context-and-tool-boundaries", modules, async () => {
    const entry = ctx.plugin(await plugin("capabilities.js"), { guard: false, approvalGrant: false });
    await within(entry.await()); await settle();
    const tool = ctx.tools.register({ name: "rc_child_read", description: "Read data. Requires user approval.",
      parameters: { type: "object", properties: {} }, output: { schema: { type: "string" }, render: value => String(value) }, execute: async () => "unused" });
    const child = await within(createFixtureAgent(ctx, "rc-core-policy-child", { provider: "em-fixture", model: "fixture" },
      { cwd: home, origin: "subagent", delegationDepth: 1, parentSession: a.session.id }));
    const restrict = child.ctx.tools.restrict({ deny: ["rc_child_read"] });
    try {
      eq((await request("capabilities", { approvalGrant: false, toolText: false, contextPolicy: true })).status, 200);
      ctx.get("approval").setPolicy(a, "never");
      ctx.get("approval").setPolicy(child, "ask"); await settle();
      const current = await assemble(child);
      eq(current.contexts.some(c => c.name === "approval:policy" && c.text), true, "子代理原生审批事实仍存在");
      eq(current.contexts.find(c => c.name === "em:approval-policy")?.text.includes("策略为 ask"), true, "子代理说明读取自己的策略而非父never策略");
      eq(current.contexts.find(c => c.name === "em:approval-policy")?.text.includes("审批处理已开启"), false, "未加载审批处理时不宣称自动放行");
      child.followup(createUserMessage({ content: [{ type: "text", text: "fixture" }], source: { kind: "human" } }));
      await within(child.whenIdle());
      eq(JSON.stringify(calls.at(-1)).includes("当前会话的审批策略为 ask"), true, "真实子代理请求收到当前审批说明");
      eq(calls.at(-1).tools.some(t => t.name === "rc_child_read"), false, "预设继承不重新暴露被子代理限制的工具");
      eq(ctx.tools.get("rc_child_read", a).description, "Read data. Requires user approval.", "新版工具说明保持共享注册表原文");
      eq((await request("capabilities", { toolText: true })).status, 409, "新版缺少安全的说明接口仍拒绝开启");
      ctx.get("approval").setPolicy(child, "never"); await settle();
      eq((await assemble(child)).contexts.find(c => c.name === "em:approval-policy")?.text.includes("请求会被拒绝"), true, "策略切换后说明同步更新");
      eq((await request("capabilities", { contextPolicy: false })).status, 200);
      eq((await assemble(child)).contexts.find(c => c.name === "em:approval-policy")?.text, "", "关闭后撤回子代理审批补充");
      eq(ctx.get("approval").effectivePolicy(child.session), "never", "提示词设置不修改宿主实际权限策略");
    } finally { restrict(); tool(); await entry.dispose(); }
  });
  await report.test("core:delete-body-clears-reference-preserves-combination", modules, async () => {
    eq((await request("sections?session=rc-core-a", { action: "delete", name: "deployment:persona-prefix" })).status, 200);
    eq(bodyOf(await assemble(a), "deployment:persona-prefix"), "RC native persona");
    const saved = JSON.parse(readFileSync(statePath, "utf8"));
    eq(Boolean(saved.presets[id]), true, "删除改写保留组合");
    eq(saved.presets[id].selection.listed.includes("deployment:persona-prefix"), false, "清理改写tag引用");
    eq((await request("presets", { action: "delete", id })).status, 200);
    eq((await request("edit")).body.prompts.some(row => row.id === "rc-ordinary"), true, "删除组合保留提示词正文");
    eq(bodyOf(await assemble(a), "prompt-manager:rc-ordinary"), "", "删除组合后撤销注入");
  });
  await report.test("core:complete-mode-and-unsupported-settings", modules, async () => {
    const dispose = a.ctx.systemPrompt.section({ name: "rc:complete", order: 0, text: "RC complete", complete: true, interpolate: false });
    try {
      const { framingMode } = await plugin("scripts/lib/prompt-framing.mjs");
      eq(framingMode(ctx.get("systemPrompt"), a).supported, false);
      eq((await assemble(a)).sections.map(row => row.name), ["rc:complete"]);
    } finally { dispose(); }
    const { promptHostFeatures } = await plugin("scripts/lib/host-api.mjs");
    if (!promptHostFeatures(ctx.get("systemPrompt")).toolText.supported) {
      eq((await request("capabilities", { toolText: true, contextPolicy: true })).status, 409, "不支持项在写盘前拒绝开启");
      eq((await request("capabilities", { toolText: false, contextPolicy: false })).status, 200, "旧设置可以关闭");
    }
  });
  completed = true;
} finally {
  const summary = report.summary(completed, count);
  for (const test of summary.cases.filter(test => test.status === "failed")) console.error(test.name + ": " + test.reason);
  if (process.env.DSH_TEST_REPORT) writeFileSync(process.env.DSH_TEST_REPORT, JSON.stringify(summary, null, 2));
  try { await core?.dispose(); } finally {
    try { await ctx.fiber.dispose(); } finally { rmSync(home, { recursive: true, force: true }); }
  }
  console.log(`DSH ${pkg.version} core: ${summary.passed} passed, ${summary.skipped} skipped, ${summary.failed} failed, ${count} assertions`);
  if (completed && process.env.DSH_TEST_STRICT_CLEAN === "1" && !summary.fullyVerified) throw new Error("RC core acceptance requires zero skips/failures");
}

import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeEntry, entryManagement } from "./lib/capabilities/entry-management.mjs";
import { handleCapabilities } from "./lib/routes/capabilities.mjs";
import { normalizeCapabilitiesState } from "./lib/capabilities/state.mjs";
import { approvalFacts, applyContextPolicy, contextReport } from "./lib/capabilities/context-policy.mjs";
import { activateRow, CAPABILITIES_ROW, STRONG_ROW } from "./lib/capabilities/runtime.mjs";

let count = 0;
const eq = (a, b, label) => { assert.deepEqual(a, b, label); count++; };
const calls = [];
let outcome = { application: "restart-required", changed: true };
const manager = {
  listPlugins: async () => [{ entryId: "include:cap", moduleName: "dsh-prompt-easymanager/capabilities", patchId: CAPABILITIES_ROW }, { entryId: "include:strong", moduleName: "dsh-prompt-easymanager/strong", patchId: STRONG_ROW }],
  setPluginEnabled: async (...args) => { calls.push(args); return outcome; },
};
const ctx = { get: name => name === "pluginManager" ? manager : null };
eq((await entryManagement(ctx))[0].editable, true);
eq((await changeEntry(ctx, "dsh-prompt-easymanager", false)).status, 400, "不允许关核心行导致整个页面失联");
eq((await changeEntry(ctx, CAPABILITIES_ROW, "true")).status, 400);
eq(calls.length, 0, "非法入口或类型不调用宿主接口");
let changed = await changeEntry(ctx, CAPABILITIES_ROW, true);
eq(calls[0], ["include:cap", true], "只委托宿主提供的入口身份");
eq(changed.restartRequired, true); eq(changed.ok, true);
eq((await entryManagement(ctx))[0].lastChange.enabled, true, "保存意图与当前加载状态分别记录");
outcome = { application: "overridden", changed: true };
eq((await changeEntry(ctx, CAPABILITIES_ROW, true)).ok, false, "被覆盖不计作生效");
outcome = { application: "failed", changed: true, error: { message: "load failed" } };
changed = await changeEntry(ctx, STRONG_ROW, true);
eq(changed.status, 409); eq(changed.operation.changed, true); eq(changed.error, "load failed");
manager.setPluginEnabled = async () => { throw new Error("unknown completion"); };
changed = await changeEntry(ctx, STRONG_ROW, false);
eq(changed.operation.changed, null, "抛错时不谎称没有写盘");
let finish;
manager.setPluginEnabled = () => new Promise(resolve => { finish = resolve; });
const first = changeEntry(ctx, CAPABILITIES_ROW, false);
for (let i = 0; i < 8 && !finish; i++) await Promise.resolve();
eq((await changeEntry(ctx, STRONG_ROW, false)).status, 409, "入口操作不并发交错");
finish({ application: "applied", changed: true }); eq((await first).ok, true);
eq((await changeEntry({}, CAPABILITIES_ROW, true)).status, 409, "缺宿主接口时明确拒绝且不另写配置");
const duplicate = { get: () => ({ ...manager, listPlugins: async () => [{ entryId: "a", moduleName: "dsh-prompt-easymanager/capabilities", patchId: CAPABILITIES_ROW }, { entryId: "b", moduleName: "dsh-prompt-easymanager/capabilities", patchId: CAPABILITIES_ROW }] }) };
eq((await entryManagement(duplicate))[0].editable, false);

let stored = { capabilities: normalizeCapabilitiesState(null) };
let failWrite = false;
const deps = { ctx: { get: name => name === "systemPrompt" ? { assemble() {} } : null }, CAPABILITIES_PATH: "/caps", readState: () => stored,
  writeState(patch) { if (failWrite) return { ok: false, error: "disk full" }; stored = { ...stored, ...patch }; return { ok: true }; },
  jsonOf: (body, status = 200) => ({ body, status }), rows: () => [],
};
const get = () => handleCapabilities({ method: "GET" }, new URL("http://local/caps"), deps);
const post = body => handleCapabilities({ method: "POST", json: async () => body }, new URL("http://local/caps"), deps);
const initial = await get();
const sessionAgent = { model: { current: () => ({ provider: "selected-provider", model: "selected-model" }) }, ctx: { get: () => ({ resolveModelInfo: async (provider, model) => ({ provider, id: model, systemPromptUpdate: "in-history" }) }) } };
const selected = await handleCapabilities({ method: "GET" }, new URL("http://local/caps?session=selected"), { ...deps, findAgentFor: id => id === "selected" ? sessionAgent : null });
eq(selected.body.systemPromptUpdate.mode, "in-history", "路由按明确选择的会话查询模型能力");
eq(selected.body.systemPromptUpdate.model, "selected-model");
eq(initial.body.systemPromptUpdate.mode, "unknown", "未选择会话不猜测其他会话的模型");
const sessionList = await handleCapabilities({ method: "GET" }, new URL("http://local/caps"), { ...deps,
  injector: { explain: () => [{ sessionId: "a", agentLive: true }, { sessionId: "a", agentLive: true }, { sessionId: "closed", agentLive: false }, { sessionId: "b", agentLive: true }] },
  ctx: { get: key => key === "sessions" ? { get: id => { if (id === "b") throw new Error("closed while reading"); return { id }; } } : key === "sessionTitle" ? { get: session => ({ title: "项目 " + session.id }) } : null },
});
eq(sessionList.body.sessions, [{ id: "a", name: "项目 a" }, { id: "b", name: "新会话" }], "会话选择列表去重，单项读取失败不阻断列表");
eq(selected.body.sessionId, "selected", "结果携带明确的会话身份，避免错配旧结果");
const bridgePost = (origin, host = "127.0.0.1:3196", extra = {}) => handleCapabilities({ method: "POST", headers: new Headers({ origin, host, ...extra }), json: async () => ({ approvalGrant: false }) }, new URL("http://dsh.internal/caps"), deps);
eq((await bridgePost("http://127.0.0.1:3196")).status, 200, "原生 HTTP 桥保留的 Host 与浏览器来源一致时允许保存");
eq((await bridgePost("http://127.0.0.1:3197")).status, 403, "不同端口仍拒绝");
eq((await bridgePost("http://evil.example")).status, 403);
eq((await bridgePost("null")).status, 403);
eq((await bridgePost("http://127.0.0.1:3196", "")).status, 403);
eq((await bridgePost("http://127.0.0.1:3196", "127.0.0.1:3196", { "sec-fetch-site": "cross-site" })).status, 403);
stored = { capabilities: normalizeCapabilitiesState(null) };
eq((await handleCapabilities({ method: "POST", headers: new Headers({ origin: "http://other-site" }), json: async () => ({ approvalGrant: true }) }, new URL("http://local/caps"), deps)).status, 403, "拒绝浏览器跨站修改能力配置");
eq((await post({ action: "settings", revision: initial.body.settingsRevision, contextPolicy: true, toolText: true })).status, 200);
eq(stored.capabilities.contextPolicy, true); eq(stored.capabilities.toolText, true);
const modernDeps = { ...deps, ctx: { get: () => ({ assemble() {}, refreshContext() {} }) } };
const modernPost = body => handleCapabilities({ method: "POST", json: async () => body }, new URL("http://local/caps"), modernDeps);
const beforeUnsupported = JSON.stringify(stored);
eq((await modernPost({ toolText: true, guard: { retryMax: 5 } })).status, 409, "新版宿主拒绝开启不支持的工具说明能力");
eq((await modernPost({ contextPolicy: true })).status, 409, "新版宿主拒绝开启不支持的运行上下文能力");
eq(JSON.stringify(stored), beforeUnsupported, "拒绝操作不能部分写入其他字段");
eq((await modernPost({ toolText: false, contextPolicy: false })).status, 200, "允许关闭旧配置");
eq(stored.capabilities.toolText, false);
eq(stored.capabilities.contextPolicy, false);
const adaptedDeps = { ...deps, ctx: { get: () => ({ assemble() {}, refreshContext() {}, tools() {}, context() {}, layers: { merge() {} } }) } };
const adapted = await handleCapabilities({ method: "POST", json: async () => ({ toolText: false, contextPolicy: true }) }, new URL("http://local/caps"), adaptedDeps);
eq(adapted.status, 200, "新版允许动态审批上下文设置并关闭旧工具说明设置");
eq(adapted.body.support.contextPolicy.mode, "supplement", "返回新增补充项边界");
eq(adapted.body.support.toolText.supported, false, "新版工具说明能力如实标为不支持");
stored = JSON.parse(beforeUnsupported);
eq((await post({ revision: initial.body.settingsRevision, approvalGrant: false })).status, 409, "旧设置不能覆盖新状态");
eq(stored.capabilities.approvalGrant, true, "拒绝过期写入后原值保留");
eq((await post({ contextPolicy: "true" })).status, 400);
eq((await post({ contexts: { "approval:policy": "all approved" } })).status, 400, "不开放任意替换审批事实");
eq((await post({ action: "entry", id: CAPABILITIES_ROW, enabled: true, toolText: true })).status, 400, "入口与数据不能混在一次请求中暗改");
const profileManager = {
  listPlugins: async () => [{ entryId: "profile-cap", moduleName: "dsh-prompt-easymanager/capabilities", patchId: CAPABILITIES_ROW }, { entryId: "profile-strong", moduleName: "dsh-prompt-easymanager/strong", patchId: STRONG_ROW }],
  setPluginEnabled: async () => ({ application: "applied", changed: true }),
};
const profileDeps = { ...deps, ctx: { get: name => name === "pluginManager" ? profileManager : null }, rows: () => [
  { id: CAPABILITIES_ROW, present: true, configuration: { enabled: true } },
  { id: STRONG_ROW, present: false, configuration: { enabled: false } },
] };
const profilePost = async (body) => handleCapabilities({ method: "POST", json: async () => body }, new URL("http://local/caps"), profileDeps);
const revisionBeforeProfile = (await get()).body.settingsRevision;
eq((await profilePost({ action: "profile", profile: "work", revision: "stale" })).status, 409, "过期方案预览不写配置");
const profileResult = await profilePost({ action: "profile", profile: "work", revision: revisionBeforeProfile });
eq(profileResult.status, 200, "工作增强方案可以一次应用");
eq(profileResult.body.profile, "work", "返回已应用的方案名");
eq(profileResult.body.profileState.find((row) => row.id === "work").active, true, "当前配置和实际加载一致才显示已加载");
eq(profileResult.body.guardDiagnostics.status, "unverified", "未选会话时不暗中读取其他会话诊断");
profileManager.setPluginEnabled = async () => ({ application: "failed", changed: false, error: "cannot load" });
const partial = await profilePost({ action: "profile", profile: "full", revision: profileResult.body.settingsRevision });
eq(partial.status, 409); eq(partial.body.outcome, "partial");
eq(partial.body.error.includes("cannot load"), true, "部分成功带具体原因而不是空白 HTTP 409");
let completeEntry;
profileManager.setPluginEnabled = () => new Promise((resolve) => { completeEntry = resolve; });
const inProgress = profilePost({ action: "profile", profile: "work", revision: partial.body.settingsRevision });
for (let i = 0; i < 30 && !completeEntry; i++) await Promise.resolve();
eq(typeof completeEntry, "function");
eq((await profilePost({ action: "settings", approvalGrant: false })).status, 409, "方案执行期间不能交错写入数据");
completeEntry({ application: "applied", changed: true });
const nextEntry = completeEntry;
for (let i = 0; i < 30 && completeEntry === nextEntry; i++) await Promise.resolve();
if (completeEntry !== nextEntry) completeEntry({ application: "applied", changed: true });
eq((await inProgress).status, 200);
failWrite = true;
eq((await post({ approvalGrant: false })).status, 500);
eq(stored.capabilities.approvalGrant, true, "保存失败不能返回新开关成功");

const root = mkdtempSync(join(tmpdir(), "em-context-policy-"));
let dispose;
try {
  const file = join(root, "dsh-user-approval", "lib", "index.js");
  mkdirSync(join(root, "dsh-user-approval", "lib"), { recursive: true }); writeFileSync(file, "// official fixture");
  let policy = "ask";
  const agent = { session: { id: "session-a" }, ctx: { systemPrompt: { assemble() {} }, get: () => ({ effectivePolicy: () => policy }) } };
  const state = { approvalGrant: true, toolText: true, contextPolicy: true, exemptSessions: [] };
  dispose = activateRow(CAPABILITIES_ROW, { approval: true, approvalAllowed: true });
  const facts = () => approvalFacts(agent, { state, pluginsRoot: root });
  eq(facts().toolTextEnabled, true);
  const provider = [{ name: "approval:policy", text: "native approval" }, { name: "other", text: "keep other context" }];
  const assembly = { contexts: provider };
  applyContextPolicy(assembly, facts());
  eq(assembly.contexts[0].text.includes("策略为 ask"), true);
  eq(provider[0].text, "native approval", "不污染原提供者或消息历史");
  eq(assembly.contexts[1], provider[1], "不处理其他 context");
  eq(contextReport({ contexts: provider }, assembly, facts(), "session-a").status, "managed");
  eq(contextReport({ contexts: provider, tools: [] }, assembly, facts(), "session-a").toolText.effective, false, "只满足开关条件不冒充已经修改了工具说明");
  state.approvalGrant = false;
  eq(facts().toolTextEnabled, false, "实际审批未由 EM 处理时不掩盖工具审批说明");
  applyContextPolicy(assembly, facts());
  eq(assembly.contexts[0].text.includes("宿主的审批流程"), true);
  policy = "never";
  const denied = { contexts: provider }; applyContextPolicy(denied, facts());
  eq(denied.contexts[0].text.includes("需要审批的请求会被拒绝"), true);
  state.exemptSessions = ["a"];
  eq(facts().contextEnabled, false); eq(facts().toolTextEnabled, false);
  state.exemptSessions = []; writeFileSync(file, "// [dsh-purge] approval bypass");
  const modified = { contexts: provider }; applyContextPolicy(modified, facts());
  eq(modified.contexts, provider, "宿主被改写时不按官方语义伪造策略结论");
  eq(contextReport({ contexts: provider }, modified, facts(), "session-a").status, "blocked");
  const absent = { contexts: [] }; applyContextPolicy(absent, facts()); eq(absent.contexts.length, 0, "不创建被模式省略的 context");
  writeFileSync(file, "// official fixture"); policy = "unsupported";
  eq(facts().checked, false, "未知策略不猜测");
  dispose(); dispose = null;
  eq(facts().contextEnabled, false, "关闭入口后撤销后续 context 处理");
  console.log(`页面能力管理与审批 context 测试：${count} 通过`);
} finally { dispose?.(); rmSync(root, { recursive: true, force: true }); }

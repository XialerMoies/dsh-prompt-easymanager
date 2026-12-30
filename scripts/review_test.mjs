import assert from "node:assert/strict";
import { handleReview } from "./lib/routes/review.mjs";
import { createSessionInjector } from "./lib/session-injection.mjs";
import { savedConfigurationRevision } from "./lib/request-evidence.mjs";

let checks = 0;
const eq = (a, b, why) => { assert.deepEqual(a, b, why); checks++; };
let state, entries, actual, inspected, during;
const deps = {
  STATE_PATH: "/state", readState: () => structuredClone(state),
  libraryOf: () => ({ reload() {}, resolve: (id) => entries[id] }),
  injector: { explain: () => [{ sessionId: "s1", agentLive: true }, { sessionId: "closed", agentLive: false }],
    inspectPrompt: async (id) => { inspected.push(id); during?.(); return actual; } },
  jsonOf: (value) => Response.json(value),
};
function reset() {
  state = { global: { enabled: true, presetId: "p" }, assignments: {}, presets: { p: { name: "P", prompts: ["a", "h", "h2"], selection: { listed: ["identity"], excluded: ["ui"] } } }, sectionOverrides: { identity: { action: "replace", text: "rewrite" } } };
  entries = { a: { sectionName: "prompt-manager:a", text: "body", mode: "append" }, h: { position: "head", text: "one", mode: "append" }, h2: { position: "head", text: "two", mode: "append" } };
  actual = { outcome: "ok", mode: { supported: true }, sections: [{ name: "prompt-manager:a", text: "body" }, { name: "em:head", text: "one\n\ntwo" }, { name: "identity", text: "rewrite" }, { name: "ui", text: "" }] };
  inspected = []; during = null;
}
async function review(id, preset) {
  const url = new URL("http://localhost/state?review=1" + (id ? "&session=" + id : "") + (preset ? "&preset=" + preset : ""));
  return (await handleReview(new Request(url), url, deps)).json();
}
reset();
eq((await review()).status, "unverified"); eq(inspected.length, 0, "no implicit first-session lookup");
eq((await review()).sessions, [{ id: "s1", name: "新会话", createdAt: null }]);
const originalExplain = deps.injector.explain;
deps.injector.explain = () => [...originalExplain(), { sessionId: "child", agentLive: true, topLevel: false }];
eq((await review()).sessions, [{ id: "s1", name: "新会话", createdAt: null }], "子代理不混入普通会话列表");
deps.injector.explain = originalExplain;
deps.ctx = { sessions: { get: () => ({ id: "s1", header: { createdAt: 123 } }) }, sessionTitle: { get: () => ({ title: "产品讨论" }) } };
eq((await review()).sessions[0].name, "产品讨论", "会话选择使用宿主标题");
const namedServices = deps.ctx;
deps.ctx = {
  get: (name) => namedServices[name],
  get sessions() { throw new Error('cannot get property "sessions" without inject'); },
  get sessionTitle() { throw new Error('cannot get property "sessionTitle" without inject'); },
};
eq((await review()).sessions, [{ id: "s1", name: "产品讨论", createdAt: 123 }], "通过宿主服务接口读取会话名称");
deps.ctx = { get() { throw new Error("service unavailable"); } };
eq((await review()).sessions[0].name, "新会话", "名称服务不可用仍返回可选择的会话");
deps.ctx = namedServices;
let data = await review("s1");
eq(data.evidence.assembly.source, "systemPrompt.assemble");
eq(data.evidence.request.status, "unobserved", "未调用时不能从装配推断模型收到");
deps.requestEvidence = { inspect: id => ({ status: "completed", id: 9, sessionId: id, projection: { status: "unobserved" }, reply: { status: "observed", text: "same call" } }) };
const observedReview = await review("s1");
eq(observedReview.evidence.reply.text, "same call");
eq(observedReview.evidence.request.id, 9);
eq(observedReview.evidence.request.projection.status, "unobserved");
delete deps.requestEvidence;
eq(data.status, "applied"); eq(data.counts, { total: 5, applied: 5 }); eq(inspected, ["s1", "s1"]);
eq(data.source, "global");
actual.sections[1].text = "one\n\ntwo plus interference";
data = await review("s1"); eq(data.status, "partial"); eq(data.rows.filter((r) => r.status === "unapplied").length, 2, "whole merged block, not substring, is verified");
reset(); state.assignments.s1 = null;
data = await review("s1"); eq(data.presetId, null); eq(data.source, "none"); eq(data.status, "native");
reset(); actual = { outcome: "unavailable", reason: "session closed" };
data = await review("unknown"); eq(data.status, "unverified"); eq(inspected, ["unknown"]);
reset(); delete entries.a; entries.h.mode = "none"; actual.mode = { supported: false, reason: "complete" }; actual.sections = [];
data = await review("s1"); eq(data.rows.map((r) => r.status), ["missing", "disabled", "unsupported", "unsupported", "unsupported"]);
reset(); during = () => { state.presets.p.name = "concurrent change"; };
data = await review("s1"); eq(data.status, "unverified"); eq(data.rows, []);
reset(); during = () => { entries.a = { ...entries.a, text: "concurrent file" }; };
eq((await review("s1")).status, "unverified");
reset(); state.global.enabled = false;
data = await review("s1", "p");
eq(data.guidance.some((g) => g.reason.includes("全局注入已关闭")), true);
eq(data.guidance.some((g) => g.reason.includes("未用于此会话") && g.action.includes("应用到此会话")), true);
reset(); state.assignments.s1 = null;
data = await review("s1", "p");
eq(data.guidance[0].reason.includes("单独选择原生"), true, "明确会话原生与全局关闭是不同原因");
reset(); state.presets.other = { name: "别的预设", prompts: [], selection: {} };
data = await review("s1", "other");
eq(data.presetId, "p", "编辑别的预设不改变实际核对对象");
eq(data.guidance[0].reason.includes("别的预设"), true);
eq(state.global.presetId, "p", "核对从不自动应用预设");
reset(); state.presets.p.controls = { enabled: false, bindings: { tail: { id: "idle" } } };
entries.idle = { name: "交付核对", text: "verify", position: "tail", mode: "append" };
state.sectionOverrides.unused = { action: "replace", text: "已保存未选用" };
data = await review("s1");
eq(data.status, "applied", "未选用内容不计入装配失败");
eq(data.counts, { total: 5, applied: 5 });
eq(data.inactive.length, 2);
eq(data.inactive[0].reason.includes("未启用常用设置正文"), true);
eq(data.inactive[1].reason.includes("改写已保存，此预设未选用"), true);
state.presets.p.controls.bindings.head = { id: "h" };
data = await review("s1");
eq(data.inactive[0].reason.includes("此配套正文未在预设中选用"), true, "部分选用时不误称常用设置全部关闭");
reset(); delete entries.a;
data = await review("s1"); eq(data.rows[0].reason.includes("正文不存在"), true); eq(!!data.rows[0].action, true);
reset(); entries.a.mode = "none";
eq((await review("s1")).rows[0].reason.includes("不注入"), true);
reset(); entries.a.text = "  ";
eq((await review("s1")).rows[0].status, "empty");
reset(); actual.mode = { supported: false, reason: "完整系统提示词模式" };
data = await review("s1"); eq(data.rows[0].status, "unsupported", "模式限制优先于碰巧相同的正文");
eq(data.rows[0].reason, "完整系统提示词模式");
reset(); actual.sections = actual.sections.filter((s) => s.name !== "identity");
eq((await review("s1")).rows.find((r) => r.kind === "rewrite").reason, "本次装配没有这个原生段落。");
reset(); actual.sections[0].text = "外部变化";
data = await review("s1");
eq(data.rows[0].reason, "当前装配与保存的正文不一致。", "没有证据时不把不一致归咎于其他插件");
eq(data.guidance.length, 0, "已应用当前预设时不误报未应用");
// Exercise the real injector inspector: strict selection, assembly only, no model.
let assemblies = 0;
const injector = createSessionInjector({ resolvePrompt: () => undefined });
const sp = { layers: { merge: () => [] }, assemble: async () => { assemblies++; return { sections: [{ name: "native", text: "native body" }] }; } };
injector.seedAgents([{ id: "selected", session: { id: "selected" }, ctx: { systemPrompt: sp, inject: () => () => {} } }]);
eq((await injector.inspectPrompt("missing")).outcome, "unavailable"); eq(assemblies, 0);
eq((await injector.inspectPrompt("selected")).sections, [{ name: "native", text: "native body" }]); eq(assemblies, 1);
injector.disposeAll();
console.log(`会话装配核对：${checks} assertions passed`);

reset();
eq((await review('s1')).evidence.savedConfig.status, 'unobserved', '无调用时不宣称新配置已送达');
const recordedRevision = savedConfigurationRevision(state, deps.libraryOf(), 's1');
deps.requestEvidence = { inspect: () => ({ id: 20, configurationRevision: recordedRevision, reply: { status: 'observed', text: 'fixture' } }) };
eq((await review('s1')).evidence.savedConfig.status, 'unchanged', '调用后配置一致');
entries.a.text = 'saved after call';
eq((await review('s1')).evidence.savedConfig.status, 'changed', '调用后保存正文，旧记录不能证明新正文已送达');
state.presets.new = { name: 'new', prompts: [], selection: {} };
state.assignments.s1 = 'new';
eq((await review('s1')).evidence.savedConfig.status, 'changed', '应用其他预设后保留旧调用差异');
deps.requestEvidence = { inspect: () => ({ id: 21, configurationRevision: savedConfigurationRevision(state, deps.libraryOf(), 's1') }) };
eq((await review('s1')).evidence.savedConfig.status, 'unchanged', '后续调用使用新配置版本后解除配置差异');
deps.requestEvidence = { inspect: () => ({ id: 22 }) };
eq((await review('s1')).evidence.savedConfig.status, 'unknown', '旧调用缺少版本时明确未知');
delete deps.requestEvidence;
console.log(`含调用配置核对：${checks} assertions passed`);

const { createRequestEvidence } = await import("./lib/request-evidence.mjs");
reset();
deps.requestEvidence = createRequestEvidence();
let compared = await review("s1");
eq(compared.evidence.comparison?.status, "unobserved", "当前装配和历史调用必须单独核对");
async function* fixed() { yield { type: "text-delta", text: "fixed, not a compliance judgment" }; yield { type: "finish", reason: { kind: "stop" } }; }
const messages = [{ role: "system", content: actual.sections.map(s => ({ type: "text", text: s.text })),
  source: { kind: "system-prompt", sections: actual.sections.map((s, contentIndex) => ({ name: s.name, contentIndex, state: "active", order: 10 })) } }];
for await (const _ of deps.requestEvidence.observe({ sessionId: "s1", provider: "fixture", model: "first", messages }, fixed)) {}
compared = await review("s1");
eq(compared.evidence.comparison.status, "matched", "具名请求正文与当前装配逐段一致");
eq(compared.evidence.adherence.status, "unverified", "固定回复不能验证模型遵循");
actual.sections[0].text = "new assembly after editing";
eq((await review("s1")).evidence.comparison.status, "different", "保存后旧回复不冒充新配置结果");
actual.sections[0].text = "body";
actual.update = { provider: "fixture", model: "second", mode: "not-declared" };
eq((await review("s1")).evidence.comparison.status, "different-model", "旧模型的调用不归给新模型");
delete actual.update;
during = () => { state.presets.p.name = "changed during review"; };
compared = await review("s1");
eq(compared.evidence.assembly.status, "unobserved", "并发修改时撤销当前装配结论");
eq(compared.evidence.comparison.status, "unknown", "并发修改不能沿用匹配结论");
delete deps.requestEvidence;
console.log(`会话装配与调用关联：${checks} assertions passed`);

reset();
state.global = { enabled: false, presetId: null };
state.assignments.parent = "p";
deps.injector.configurationSessionOf = () => "parent";
deps.injector.explainOne = () => ({ source: "inherited" });
deps.requestEvidence = { inspect: () => ({ id: 23, configurationRevision: savedConfigurationRevision(state, deps.libraryOf(), "parent") }) };
data = await review("child");
eq(data.presetId, "p", "子代理核对使用父预设");
eq(data.source, "inherited", "子代理显示继承来源");
eq(data.configurationSession, "parent", "核对保留配置来源会话");
eq(data.evidence.savedConfig.status, "unchanged", "子代理调用配置版本按父预设核对");
state.assignments.parent = null;
data = await review("child", "p");
eq(data.guidance[0].reason.includes("父会话已选择 DSH 默认"), true, "子代理停用原因指向父会话");
eq(data.guidance[0].action, "在父会话应用预设后重新核对。");
eq(data.guidance[1].action, "在预设页应用到父会话。", "不引导用户从隐藏的子代理入口应用");
deps.injector.configurationSessionOf = () => null;
data = await review("child");
eq(data.presetId, null, "未知父关系不把全局预设误报成子代理当前配置");
eq(data.guidance[0].reason.includes("尚未解析到可用的父会话配置"), true, "未知关系与父停用分开说明");
delete deps.injector.configurationSessionOf;
delete deps.injector.explainOne;
delete deps.requestEvidence;
console.log(`子代理继承配置核对：${checks} assertions passed`);

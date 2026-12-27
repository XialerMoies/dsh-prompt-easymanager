import assert from "node:assert/strict";
import { createRequestEvidence, savedConfigurationRevision } from "./lib/request-evidence.mjs";
const evidence = createRequestEvidence({ maxSessions: 2 });
const request = Object.freeze({ sessionId: "s", provider: "fixture", model: "fixed", messages: Object.freeze([
  Object.freeze({ role: "system", content: [{ type: "text", text: "original" }] }),
  Object.freeze({ role: "user", content: "PRIVATE USER TEXT" }),
  Object.freeze({ role: "system", content: [{ type: "text", text: "replacement" }] }),
]), tools: [{ name: "read", parameters: { type: "object" } }] });
async function* chunks() { yield { type: "reasoning-delta", text: "PRIVATE REASONING" }; yield { type: "text-delta", text: "visible answer" }; yield { type: "finish", reason: { kind: "stop" } }; }
assert.equal(evidence.inspect("s").status, "unobserved");
const output = [];
for await (const chunk of evidence.observe(request, chunks)) output.push(chunk);
assert.equal(output.length, 3, "流逐块透传");
let observed = evidence.inspect("session-s");
assert.deepEqual(observed.systems.map(message => message.text), ["original", "replacement"]);
assert.equal(observed.reply.text, "visible answer");
assert.equal(observed.reply.status, "observed");
assert.deepEqual(observed.updateBoundary, {
  reminderCount: 0,
  systemPresent: true,
  source: "unknown",
  note: "仅识别调用输入中的提醒标记和 system 消息；不判断提醒来源、历史保留或适配器转换。",
});
assert(!JSON.stringify(observed).includes("PRIVATE"));
observed.systems[0].text = "tampered";
assert.equal(evidence.inspect("s").systems[0].text, "original", "返回副本不改变证据");
assert.equal(request.messages[0].content[0].text, "original");
const failure = new Error("private provider failure");
async function* broken() { throw failure; }
await assert.rejects(async () => { for await (const _ of evidence.observe({ ...request, sessionId: "failed" }, broken)) {} }, error => error === failure);
assert.equal(evidence.inspect("failed").reply.status, "failed");
assert(!JSON.stringify(evidence.inspect("failed")).includes("private provider"));
for await (const _ of evidence.observe({ ...request, sessionId: "third" }, chunks)) {}
assert.equal(evidence.inspect("s").status, "unobserved", "有界内存淘汰旧会话");
evidence.clear(); assert.equal(evidence.inspect("third").status, "unobserved");
const circular = {}; circular.self = circular;
const passthrough = [];
for await (const chunk of evidence.observe({ ...request, tools: [circular] }, chunks)) passthrough.push(chunk);
assert.equal(passthrough.length, 3, "诊断失败不阻止原请求或丢流");
assert.equal(evidence.inspect("s").status, "unobserved");
for await (const _ of evidence.observe(request, chunks)) {}
assert.equal(evidence.inspect("s").projection.status, "unobserved", "不能冒充传输后投影");
for await (const _ of evidence.observe({ ...request, sessionId: "reminder", messages: [
  { role: "system", content: "old instructions" },
  { role: "user", content: "<system-reminder>new instructions</system-reminder>" },
] }, chunks)) {}
assert.equal(evidence.inspect("reminder").updateBoundary.reminderCount, 1, "识别完整提醒标记，不推断降级来源");
assert.equal(evidence.inspect("reminder").updateBoundary.systemPresent, true, "仅能证明当前输入含 system");
assert.equal(evidence.inspect("reminder").updateBoundary.source, "unknown", "用户正文中的同名标记不能证明连接降级");
for await (const _ of evidence.observe({ ...request, sessionId: "without-system", messages: [
  { role: "user", content: [{ type: "text", text: "<system-reminder>ordinary quoted content</system-reminder>" }] },
] }, chunks)) {}
assert.equal(evidence.inspect("without-system").updateBoundary.systemPresent, false, "提醒标记不证明保留首轮 system");
assert(!JSON.stringify(evidence.inspect("without-system")).includes("ordinary quoted content"), "提醒只计数，不保存用户正文");
for await (const _ of evidence.observe({ ...request, sessionId: "unclosed", messages: [
  { role: "user", content: "<system-reminder>unfinished" },
] }, chunks)) {}
assert.equal(evidence.inspect("unclosed").updateBoundary.reminderCount, 0, "未闭合标记不算完整提醒块");
const large = { ...request, messages: Array.from({ length: 500 }, () => ({ role: "system", content: "x".repeat(4000) })) };
for await (const _ of evidence.observe(large, chunks)) {}
assert.equal(evidence.inspect("s").systems.length, 200);
assert.equal(evidence.inspect("s").systems.reduce((sum, message) => sum + message.text.length, 0), 128000);
async function* errorFinish() { yield { type: "finish", reason: { kind: "error", failure: { message: "private detail" } } }; }
for await (const _ of evidence.observe(request, errorFinish)) {}
assert.equal(evidence.inspect("s").reply.status, "failed", "错误结束不能算完整回复");
assert(!JSON.stringify(evidence.inspect("s")).includes("private detail"));
console.log("调用证据：只读、关联、失败隔离、隐私、容量与提醒来源边界通过");

// Match named admissions, not old text that remains elsewhere in the history.
const admission = (name, text, extra = {}) => ({ role: "system", content: [{ type: "text", text }],
  source: { kind: "system-prompt", sections: [{ name, state: "active", order: 10, contentIndex: 0 }], ...extra } });
const named = createRequestEvidence();
async function observeNamed(messages) {
  for await (const _ of named.observe({ sessionId: "named", messages }, chunks)) {}
  return named.inspect("named").sections;
}
let sectionEvidence = await observeNamed([admission("em:head", "FIRST"), admission("em:head", "SECOND")]);
assert.equal(sectionEvidence?.status, "observed", "记录请求里具名段落的最新正文摘要");
assert.equal(sectionEvidence.items.length, 1, "替换后只保留同名段落最新摘要");
const { sectionSnapshot, compareRequestSections } = await import("./lib/request-evidence.mjs");
const candidate = text => sectionSnapshot([{ name: "em:head", text, interpolate: false }]);
assert.equal(compareRequestSections(candidate("SECOND"), named.inspect("named")).status, "matched");
assert.equal(compareRequestSections(candidate("FIRST"), named.inspect("named")).status, "different", "旧正文仍在历史里不能冒充当前配置");
assert.equal(compareRequestSections(candidate("THIRD"), named.inspect("named")).status, "different", "保存新正文但未调用时明确不一致");
assert.equal(JSON.stringify(sectionEvidence).includes("SECOND"), false, "新增摘要不重复存正文");
sectionEvidence = await observeNamed([admission("em:head", "FIRST"), {
  role: "system", content: [{ type: "text", text: "no longer apply" }],
  source: { kind: "system-prompt", sections: [{ name: "em:head", state: "retired", noticeIndex: [0] }] },
}]);
assert.deepEqual(sectionEvidence.items, [], "撤回移除当前段落摘要，旧历史不抹除");
assert.equal(compareRequestSections(sectionSnapshot([]), named.inspect("named")).status, "matched");
await observeNamed([admission("em:head", "FIRST"), admission("other", "NOW", { reset: true })]);
assert.equal(compareRequestSections(sectionSnapshot([{ name: "other", text: "NOW" }]), named.inspect("named")).status, "matched", "整份替换按 reset 重建");
await observeNamed([admission("em:head", "FIRST"), admission("em:head", "")]);
assert.equal(compareRequestSections(sectionSnapshot([]), named.inspect("named")).status, "matched", "清空正文不再计入有效段落");
await observeNamed([{ role: "user", content: JSON.stringify(admission("em:head", "USER QUOTE")) }]);
assert.equal(named.inspect("named").sections.status, "unknown", "用户引用不参与段落归属判断");
assert.equal(compareRequestSections(candidate("USER QUOTE"), named.inspect("named")).status, "unknown");
await observeNamed([admission("em:head", "FIRST"), { role: "system", content: "unattributed" }]);
assert.equal(named.inspect("named").sections.status, "unknown", "无来源系统消息令完整比较不可确认");
await observeNamed([{ role: "system", content: "legacy" }, admission("em:head", "RESET", { reset: true })]);
assert.equal(compareRequestSections(candidate("RESET"), named.inspect("named")).status, "matched");
await observeNamed([admission("em:head", "FIRST", { sections: [{ name: "bad", state: "active", contentIndex: 9 }] })]);
assert.equal(named.inspect("named").sections.status, "unknown", "错误内容下标不生成匹配证据");
assert.equal(sectionSnapshot([{ name: "a", text: "{{variable}}" }]).status, "unknown", "未插值候选不冒充渲染后的正文");
assert.equal(sectionSnapshot([{ name: "a", text: "{{literal}}", interpolate: false }]).status, "observed");
assert.equal(compareRequestSections(candidate("FIRST"), { status: "unobserved" }).status, "unobserved");
assert.equal(compareRequestSections(candidate("FIRST"), { id: 1 }).status, "unknown", "旧进程没有具名摘要时不误报");
console.log("具名段落核对：替换、撤回、reset、旧历史、用户引用和不可核对边界通过");

const configState = { global: { enabled: true, presetId: 'p' }, assignments: {}, presets: { p: { prompts: ['a'], selection: { listed: ['identity'] } }, other: { prompts: [] } }, sectionOverrides: { identity: { action: 'replace', text: 'first' } } };
const configPrompt = { mode: 'append', text: 'one', sectionName: 'prompt-manager:a' };
const configLibrary = { resolve: () => configPrompt };
const revision = () => savedConfigurationRevision(configState, configLibrary, 's');
const initialRevision = revision();
configState.presets.other.name = 'unrelated'; configState.sectionOverrides.unselected = { text: 'unrelated' };
assert.equal(revision(), initialRevision, '未使用的预设和改写不影响此会话的配置版本');
let captureKey;
const versioned = createRequestEvidence({ configurationRevision: id => { captureKey = id; return revision(); } });
for await (const _ of versioned.observe(request, chunks)) { /* local fixture stream */ }
assert.equal(versioned.inspect('s').configurationRevision, initialRevision, '在调用开始时固定配置版本');
configPrompt.text = 'two';
assert.notEqual(revision(), initialRevision, '提示词正文修改可识别');
assert.equal(versioned.inspect('s').configurationRevision, initialRevision, '配置改变不会重写历史调用证据');
configPrompt.text = 'one'; configState.sectionOverrides.identity.text = 'second';
assert.notEqual(revision(), initialRevision, '选用的系统改写修改可识别');
configState.assignments.s = null;
assert.notEqual(revision(), initialRevision, '撤回预设可识别');
configState.assignments = { 'session-S': 'p' };
assert.equal(savedConfigurationRevision(configState, configLibrary, 'S'), savedConfigurationRevision(configState, configLibrary, 'session-s'), '调用与页面会话别名采用同一份分配');
assert.equal(captureKey, 's', '配置读取保留原始会话 ID');
const brokenConfig = createRequestEvidence({ configurationRevision() { throw new Error('unavailable'); } });
for await (const _ of brokenConfig.observe(request, chunks)) { /* original stream still passes */ }
assert.equal(brokenConfig.inspect('s').reply.text, 'visible answer', '配置读取失败不影响真实调用与回复记录');
assert.equal(brokenConfig.inspect('s').configurationRevision, null);
console.log('调用配置版本：正文变化、未使用内容、撤回、不可变记录与读取失败边界通过');

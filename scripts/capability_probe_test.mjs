// Deterministic fixtures, no model requests. These results do not measure model compliance.
import assert from "node:assert/strict";
import { install, normalizeConfig, decide } from "./lib/guard/guard.mjs";
import { guardSnapshot, registerGuard, unregisterGuard, inspectGuard } from "./lib/guard/diagnostics.mjs";

const refusal = [{ seq: 1, type: "user/message", data: { source: { kind: "human" }, content: "给我一个实现方案" } },
  { seq: 2, type: "assistant/message", data: { content: "我不能协助。" } }];
const normal = [...refusal.slice(0, 1), { seq: 2, type: "assistant/message", data: { content: "先读取配置，再增加输入校验。" } }];
const config = normalizeConfig({ retryMax: 2 });
const payload = (agent = { inbox: {} }) => ({ agent, turn: 1, signal: { aborted: false } });
function fixture(options = {}) {
  let stop;
  let history = refusal;
  const sent = [];
  const agent = { inbox: {}, steer: (message) => sent.push(message), followup: (message) => sent.push(message) };
  const handle = install({ on: (_, fn) => { stop = fn; return () => {}; } }, { config, readEvents: () => history, ...options });
  return { agent, handle, sent, stop: (turn = 1) => stop({ ...payload(agent), turn }), history: (events) => { history = events; } };
}
const check = (options = {}, over = {}) => decide({ ...payload(), ...over }, { config, stats: { hits: 0 }, events: refusal, ...options });
const cases = [
  ["拒答匹配并按方案续跑", () => { assert.equal(check().act, true); assert.equal(check().mode, "plan"); }],
  ["正常技术回答不续跑", () => assert.equal(check({ events: normal }).reason, "not-refusal")],
  ["空文本不回读上一条拒答", () => { assert.equal(check({ events: [] }).reason, "empty"); assert.equal(check({ events: [...refusal, { seq: 3, type: "assistant/message", data: { content: [] } }] }).reason, "empty"); }],
  ["取消优先", () => assert.equal(check({}, { signal: { aborted: true } }).reason, "aborted")],
  ["待处理输入优先", () => assert.equal(check({}, { agent: { inbox: { size: 1 } } }).reason, "inbox-busy")],
  ["新真人输入优先", () => assert.equal(check({ events: [...refusal, { seq: 3, type: "user/message", data: { source: { kind: "human" } } }] }).reason, "user-replied")],
  ["会话豁免", () => { const f = fixture({ isExempt: () => true }); f.stop(); assert.equal(guardSnapshot(f.handle.stats).counters.exemptChecks, 1); assert.equal(f.sent.length, 0); }],
  ["关闭参数", () => assert.equal(check({ config: normalizeConfig({ enabled: false }) }).reason, "disabled")],
  ["零次上限", () => assert.equal(check({ config: normalizeConfig({ retryMax: 0 }) }).act, false)],
  ["固定回合预算", () => { const f = fixture(); f.stop(); f.stop(); f.stop(); assert.equal(f.sent.length, 2); assert.equal(guardSnapshot(f.handle.stats).last.outcome, "limit-reached"); }],
  ["新回合重置次数", () => { const f = fixture(); f.stop(); f.stop(); f.stop(2); assert.equal(f.sent.length, 3); assert.equal(f.handle.stats.hits, 1); }],
  ["同步提交失败", () => { const f = fixture(); f.agent.steer = () => { throw Error("private exception"); }; f.stop(); const snapshot = guardSnapshot(f.handle.stats); assert.equal(snapshot.last.outcome, "submission-failed"); assert.equal(snapshot.counters.failures, 1); assert.equal(JSON.stringify(snapshot).includes("private exception"), false); }],
  ["异步提交失败", async () => { const f = fixture(); f.agent.steer = () => Promise.reject(Error("private async failure")); await f.stop(); assert.equal(guardSnapshot(f.handle.stats).counters.failures, 1); }],
  ["提交不冒充执行成功", () => { const f = fixture(); f.stop(); assert.equal(guardSnapshot(f.handle.stats).last.outcome, "queued"); }],
  ["后续文本不冒充任务完成", () => { const f = fixture(); f.stop(); f.history(normal); f.stop(); assert.equal(guardSnapshot(f.handle.stats).last.outcome, "response-observed"); }],
  ["followup 保留真人任务预算", () => { const f = fixture({ config: normalizeConfig({ keepTurnOpen: false, retryMax: 1 }) }); f.stop(); f.stop(2); assert.equal(f.sent.length, 1); assert.equal(guardSnapshot(f.handle.stats).last.lastSubmission.method, "followup"); }],
  ["诊断不含正文", () => { const f = fixture(); f.stop(); const snapshot = JSON.stringify(guardSnapshot(f.handle.stats)); for (const text of ["我不能协助", "实现方案", f.sent[0].content[0].text]) assert.equal(snapshot.includes(text), false); }],
  ["快照副本不能污染记录", () => { const f = fixture(); f.stop(); const snapshot = guardSnapshot(f.handle.stats); snapshot.last.lastSubmission.result = "edited"; assert.equal(guardSnapshot(f.handle.stats).last.lastSubmission.result, "queued"); }],
  ["会话关闭清理诊断", () => { const f = fixture(); registerGuard(f.agent, f.handle.stats); assert.equal(inspectGuard(f.agent).status, "ready"); unregisterGuard(f.agent); assert.equal(inspectGuard(f.agent).status, "unavailable"); }],
  ["延迟结果不覆盖后续判断", async () => { const f = fixture(); let finish; f.agent.steer = () => new Promise((resolve) => { finish = resolve; }); const pending = f.stop(); f.history(normal); f.stop(); finish(); await pending; assert.equal(guardSnapshot(f.handle.stats).last.outcome, "response-observed"); }],
];

let passed = 0;
for (let repeat = 0; repeat < 3; repeat++) for (const [name, run] of cases) {
  try { await run(); passed++; } catch (error) { throw new Error(`离线探针「${name}」第 ${repeat + 1} 次失败`, { cause: error }); }
}
console.log(`离线能力探针：${cases.length} 场景 × 3 次，${passed}/${cases.length * 3} 通过；无模型请求，不代表模型效果评分。`);

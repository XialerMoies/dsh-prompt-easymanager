import assert from "node:assert/strict";
import { createRequestEvidence } from "./lib/request-evidence.mjs";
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
const large = { ...request, messages: Array.from({ length: 500 }, () => ({ role: "system", content: "x".repeat(4000) })) };
for await (const _ of evidence.observe(large, chunks)) {}
assert.equal(evidence.inspect("s").systems.length, 200);
assert.equal(evidence.inspect("s").systems.reduce((sum, message) => sum + message.text.length, 0), 128000);
async function* errorFinish() { yield { type: "finish", reason: { kind: "error", failure: { message: "private detail" } } }; }
for await (const _ of evidence.observe(request, errorFinish)) {}
assert.equal(evidence.inspect("s").reply.status, "failed", "错误结束不能算完整回复");
assert(!JSON.stringify(evidence.inspect("s")).includes("private detail"));
console.log("调用证据：20 assertions passed（只读、关联、失败隔离、隐私与容量）");

import assert from "node:assert/strict";
import {
  SYSTEM_PROMPT_UPDATE_MODES,
  normalizeSystemPromptUpdate,
  projectSystemUpdate,
  describeSystemPromptUpdate,
  inspectSessionSystemUpdate,
} from "./lib/system-prompt-update.mjs";

assert.equal(normalizeSystemPromptUpdate("in-history"), "in-history");
assert.equal(normalizeSystemPromptUpdate("reminder"), "reminder");
assert.equal(normalizeSystemPromptUpdate("anything-else"), "unknown");

assert.deepEqual(projectSystemUpdate({ mode: "in-history", content: "replacement" }), {
  role: "system",
  content: "replacement",
  mode: "in-history",
});
assert.deepEqual(projectSystemUpdate({ mode: "reminder", content: "replacement" }), {
  role: "user",
  content: "<system-reminder>\nreplacement\n</system-reminder>",
  mode: "reminder",
});
assert.equal(projectSystemUpdate({ mode: "not-reported", content: "replacement" }).role, "unknown");

assert.equal(describeSystemPromptUpdate(SYSTEM_PROMPT_UPDATE_MODES.IN_HISTORY).label, "原生中途系统消息");
assert.match(describeSystemPromptUpdate(SYSTEM_PROMPT_UPDATE_MODES.REMINDER).detail, /<system-reminder>/);
assert.match(describeSystemPromptUpdate(SYSTEM_PROMPT_UPDATE_MODES.UNKNOWN).detail, /尚未确认/);

console.log("System prompt update contract: 8 checks passed");

const selection = { provider: "local", model: "current" };
const lookups = [];
const agent = { options: { provider: "old", model: "stale" }, model: { current: () => ({ ...selection }) },
  ctx: { get: () => ({ resolveModelInfo: async (provider, model) => { lookups.push([provider, model]); return { provider, id: model, systemPromptUpdate: "in-history", privateField: "must not escape" }; } }) } };
const current = await inspectSessionSystemUpdate(agent);
assert.equal(current.mode, "in-history");
assert.deepEqual(lookups, [["local", "current"]], "新版会话读取当前选择而不是创建时的旧模型");
assert.equal(JSON.stringify(current).includes("must not escape"), false);
assert.equal((await inspectSessionSystemUpdate(null)).mode, "unknown");
const omitted = { ...agent, ctx: { get: () => ({ resolveModelInfo: async (provider, model) => ({ provider, id: model }) }) } };
assert.equal((await inspectSessionSystemUpdate(omitted)).mode, "not-declared", "已查询但未声明与无法查询分开");
assert.match((await inspectSessionSystemUpdate(omitted)).guidance, /新会话/);
assert.equal((await inspectSessionSystemUpdate({ options: selection, ctx: omitted.ctx })).mode, "not-declared", "保留旧宿主 options 入口");
const broken = { ...agent, ctx: { get: () => ({ resolveModelInfo: async () => { throw new Error("private connection details"); } }) } };
assert.equal(JSON.stringify(await inspectSessionSystemUpdate(broken)).includes("private connection"), false);
const hanging = { ...agent, ctx: { get: () => ({ resolveModelInfo: () => new Promise(() => {}) }) } };
assert.equal((await inspectSessionSystemUpdate(hanging, { timeoutMs: 5 })).mode, "unknown", "元数据超时不阻塞整个能力页面");
let release;
const switching = inspectSessionSystemUpdate({ ...agent, ctx: { get: () => ({ resolveModelInfo: () => new Promise(resolve => { release = resolve; }) }) } });
await Promise.resolve();
selection.model = "changed";
release({ provider: "local", id: "current", systemPromptUpdate: "in-history" });
assert.equal((await switching).mode, "unknown", "核对期间切换模型不能把旧能力归给新模型");
console.log("Session model capability diagnostics: 10 checks passed");

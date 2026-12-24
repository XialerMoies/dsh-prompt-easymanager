import assert from "node:assert/strict";
import {
  SYSTEM_PROMPT_UPDATE_MODES,
  normalizeSystemPromptUpdate,
  projectSystemUpdate,
  describeSystemPromptUpdate,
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

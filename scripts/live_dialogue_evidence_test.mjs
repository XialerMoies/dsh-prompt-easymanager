import assert from "node:assert/strict";
import { inspectDelivery, projectWireBody, projectMessages } from "./lib/live-dialogue-evidence.mjs";

const text = value => ({ type: "text", text: value });
const system = (content, sections) => ({ role: "system", content: content.map(text), source: { kind: "system-prompt", sections } });
const messages = [
  system(["original"], [{ name: "persona", state: "active", contentIndex: 0 }]),
  { role: "user", content: [text("first turn")] },
  system(["The following replaces the earlier instructions from persona.", "replacement", "personal A"], [
    { name: "persona", state: "active", contentIndex: 1, noticeIndex: [0] },
    { name: "personal-a", state: "active", contentIndex: 2 },
  ]),
  system(["The earlier instructions from personal-a no longer apply."], [{ name: "personal-a", state: "retired", noticeIndex: [0] }]),
];
const input = [
  { role: "system", content: "original" },
  { role: "user", content: "first turn" },
  { role: "user", content: "<system-reminder>\nThe following replaces the earlier instructions from persona.\n\nreplacement\n\npersonal A\n</system-reminder>" },
  { role: "user", content: "<system-reminder>\nThe earlier instructions from personal-a no longer apply.\n</system-reminder>" },
];
const check = (ms = messages, payload = input, mode = "reminder") => inspectDelivery({ envelope: { messages: ms }, wire: { body: { input: payload } }, active: [{ name: "persona", text: "replacement" }], updateMode: mode });
assert.deepEqual(check(), { stateMatches: true, noticesValid: true, invalidNotices: [], wireCarriesInstructions: true, updateMode: "reminder", systemGroups: 3 });
assert.equal(check(messages, input.slice(0, -1)).wireCarriesInstructions, false, "missing wire retirement fails even when the current text appears");
const stale = structuredClone(messages); stale.pop();
assert.equal(check(stale).stateMatches, false, "old personal source must be retired");
const noNotice = structuredClone(messages); noNotice[2].content[0] = text("");
assert.equal(check(noNotice).noticesValid, false, "changed source needs a replacement notice");
const blank = structuredClone(messages); blank[3] = system(["The earlier instructions from personal-a no longer apply.", ""], [{ name: "personal-a", state: "active", contentIndex: 1, noticeIndex: [0] }]);
assert.equal(check(blank).stateMatches, true, "empty active section represents withdrawal");
assert.equal(check(messages, input, "in-history").wireCarriesInstructions, false, "reminders must not be reported as native system updates");
const nativeInput = input.map((message, index) => index < 2 ? message : ({ role: "system", content: message.content.slice("<system-reminder>\n".length, -"\n</system-reminder>".length) }));
assert.equal(check(messages, nativeInput, "in-history").wireCarriesInstructions, true);
const reordered = [input[0], input[1], input[3], input[2]];
assert.equal(check(messages, reordered).wireCarriesInstructions, false, "notice order must match the request history");
const privateContent = { role: "assistant", content: [{ type: "reasoning", text: "private" }, text("visible")], source: { kind: "model", replayState: { private: true } } };
assert.deepEqual(projectMessages([privateContent]), [{ role: "assistant", content: "visible" }]);
assert.deepEqual(projectWireBody({ model: "test", input: [{ type: "reasoning", encrypted_content: "opaque" }, { role: "user", content: [{ type: "input_text", text: "hello" }] }], headers: { authorization: "secret" } }), { model: "test", input: [{ role: "user", content: "hello" }] });
console.log("Live dialogue evidence: 10 checks passed (offline; no model requests)");

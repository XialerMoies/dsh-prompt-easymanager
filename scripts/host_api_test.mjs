import assert from "node:assert/strict";
import { liveRootAgents, visibleSectionDefinitions, promptHostFeatures } from "./lib/host-api.mjs";
import { createOverrideHooks } from "./lib/session-overrides.mjs";

const root = { session: { header: { origin: "human" } } };
const child = { session: { header: { origin: "subagent", delegationDepth: 1 } } };
assert.deepEqual(liveRootAgents({ list: () => [root, child] }), [root]);
assert.deepEqual(liveRootAgents({ roots: () => [root] }), [root]);
assert.deepEqual(liveRootAgents(null), []);
const definition = { name: "persona", complete: true, order: 0 };
assert.deepEqual(visibleSectionDefinitions({ layers: { merge: () => new Map([["persona", definition]]) } }), [definition]);
assert.deepEqual(visibleSectionDefinitions({ layers: { merge: () => new Map([["persona", [{ definition: { ...definition, complete: false } }, { definition }]]]) } }), [definition]);
assert.equal(promptHostFeatures({ systemUpdates() {} }).toolText.supported, false);
assert.equal(promptHostFeatures({ systemUpdates() {} }).contextPolicy.supported, false);
assert.equal(promptHostFeatures({ assemble() {} }).toolText.supported, true);
assert.equal(promptHostFeatures({ assemble() {} }).contextPolicy.supported, true);
let activate, listener;
const scope = { systemPrompt: { systemUpdates() {}, section: () => () => {}, layers: { merge: () => new Map() } },
  on: (_name, handler) => { listener = handler; return () => {}; } };
const hooks = createOverrideHooks({ getSectionOverrides: () => null, getFraming: () => [], log() {} });
hooks.hook({ ctx: { inject: (_deps, callback) => { activate = callback; callback(scope); return () => {}; } } }, "host-api-fixture");
activate(scope);
const refreshed = await listener({}, {}, async () => ({ sections: [] }));
assert.deepEqual(refreshed.sections.map(s => s.name), ["em:head", "em:tail"], "宿主服务重新注入后仍保留可撤回的空来源");
hooks.disposeAll();
console.log("host API: 10 assertions passed");

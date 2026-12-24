import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { editorRevision, presetRevision, promptRevision } from "./lib/editor-revision.mjs";
import { createPromptLibrary, createPromptStore, CATEGORIES, estimateTokens } from "./lib/prompt-library.mjs";
import * as presets from "./lib/presets.mjs";
import * as selection from "./lib/prompt-selection.mjs";
import { handleLibrary } from "./lib/routes/library.mjs";
import { handlePresets } from "./lib/routes/presets.mjs";
import { handleSections } from "./lib/routes/sections.mjs";

let checks = 0;
const eq = (a, b, message) => { assert.deepEqual(a, b, message); checks++; };
const home = mkdtempSync(join(tmpdir(), "dpe-editor-revision-"));
const baseDir = join(home, "prompts"), catalogPath = join(baseDir, "catalog.json");
mkdirSync(baseDir);
writeFileSync(catalogPath, JSON.stringify({ version: 1, prompts: [{ id: "a", name: "A", mode: "append", file: "a.md" }] }));
writeFileSync(join(baseDir, "a.md"), "original");
const library = createPromptLibrary({ baseDir, catalogPath });
const store = createPromptStore({ baseDir, catalogPath });
let state = { presets: { p: presets.capturePreset({ name: "P", prompts: ["a"] }) }, global: { enabled: false, presetId: null }, assignments: {}, sectionOverrides: { identity: { action: "replace", text: "old", original: "native" } } };
let syncs = 0;
const deps = { ...presets, ...selection, ctx: {}, EDIT_PATH: "/edit", PRESETS_PATH: "/presets", SECTIONS_PATH: "/sections",
  libraryOf: () => library, storeOf: () => store, readState: () => structuredClone(state),
  writeState: (patch) => { Object.assign(state, patch); }, syncInjector: () => { syncs++; },
  libraryErrors: () => [], libraryList: () => [], estimateTokens, CATEGORIES, diag: {},
  prunePresets: () => ({}), injectorOf: () => null,
  injector: { listSections: async () => ({ sections: [{ name: "identity", text: "native" }] }) },
  jsonOf: (data, status = 200) => Response.json(data, { status }),
};
async function call(handler, path, body) {
  const url = new URL("http://localhost" + path);
  const response = await handler(new Request(url, body ? { method: "POST", body: JSON.stringify(body) } : {}), url, deps);
  return { status: response.status, data: await response.json() };
}
eq(editorRevision({ b: 2, a: 1 }), editorRevision({ a: 1, b: 2 }), "object order is immaterial");
eq(editorRevision(null), null);
const baseline = (await call(handleLibrary, "/edit")).data.prompts[0].revision;
writeFileSync(join(baseDir, "a.md"), "changed outside the editor");
let result = await call(handleLibrary, "/edit", { action: "upsert", expectedRevision: baseline, prompt: { id: "a", name: "A", text: "stale" } });
eq(result.status, 409); eq(result.data.outcome, "edit-conflict");
eq(readFileSync(join(baseDir, "a.md"), "utf8"), "changed outside the editor", "external edit survives");
eq((await call(handleLibrary, "/edit", { action: "delete", id: "a", expectedRevision: baseline })).status, 409);
eq((await call(handleLibrary, "/edit", { action: "upsert", expectedRevision: null, prompt: { id: "a", name: "A", text: "collision" } })).status, 409, "new ID collision cannot overwrite");
const fresh = promptRevision(library, "a");
result = await call(handleLibrary, "/edit", { action: "upsert", expectedRevision: fresh, prompt: { id: "a", name: "A", mode: "append", text: "fresh" } });
eq(result.status, 200); eq(library.resolve("a").text, "fresh");
const oldPreset = presetRevision(state.presets.p);
state.presets.p.note = "other editor";
eq((await call(handlePresets, "/presets", { action: "update", id: "p", prompts: [], expectedRevision: oldPreset })).status, 409);
eq((await call(handlePresets, "/presets", { action: "delete", id: "p", expectedRevision: oldPreset })).status, 409);
eq(state.presets.p.prompts, ["a"]);
const currentPreset = presetRevision(state.presets.p);
state.presets.unrelated = presets.capturePreset({ name: "Other", prompts: [] });
eq((await call(handlePresets, "/presets", { action: "update", id: "p", name: "P", expectedRevision: currentPreset })).status, 200, "unrelated edit does not block save");
const rewrite = editorRevision(state.sectionOverrides.identity);
state.sectionOverrides.identity.text = "new rewrite";
for (const action of ["replace", "delete", "restore"]) {
  result = await call(handleSections, "/sections", { action, name: "identity", text: "stale", expectedRevision: rewrite });
  eq(result.status, 409, action + " rejects stale baseline");
}
eq(state.sectionOverrides.identity.text, "new rewrite");
eq(syncs, 2, "rejected writes never synchronize changes");
console.log(`编辑版本保护：${checks} assertions passed（资料：${home}）`);

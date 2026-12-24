import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, renameSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createPromptStore, createPromptLibrary } from "./lib/prompt-library.mjs";
import { createStateStore } from "./lib/host-state.mjs";
import { handleLibrary } from "./lib/routes/library.mjs";
import { handlePresets } from "./lib/routes/presets.mjs";
import { handleSections } from "./lib/routes/sections.mjs";
import { handleState } from "./lib/routes/state.mjs";
import { handleSessions } from "./lib/routes/sessions.mjs";
import * as presets from "./lib/presets.mjs";
import * as selection from "./lib/prompt-selection.mjs";
import { makeOverride } from "./lib/section-overrides.mjs";

let checks = 0;
const eq = (a, b, message) => { assert.deepEqual(a, b, message); checks++; };
const initial = () => ({ presets: { p: presets.capturePreset({ name: "P", prompts: ["a"], selection: { listed: ["identity"], known: ["identity"] } }) }, global: { enabled: true, presetId: "p" }, assignments: { s: "p" }, sectionOverrides: { identity: makeOverride({ action: "replace", text: "saved", original: "native" }) } });
const cases = [
  [handlePresets, "/presets", { action: "save", name: "New", prompts: ["a"] }],
  [handlePresets, "/presets", { action: "update", id: "p", name: "Renamed" }],
  [handlePresets, "/presets", { action: "delete", id: "p" }],
  [handlePresets, "/presets", { action: "apply", id: "p", target: "global" }],
  [handlePresets, "/presets?session=s", { action: "apply", id: "p", target: "session" }],
  ...["replace", "delete", "restore", "acknowledge"].map(action => [handleSections, "/sections", { action, name: "identity", text: "new" }]),
  [handleState, "/global", { enabled: false }],
  [handleState, "/state", { enabled: false }],
  [handleSessions, "/assign", { sessionId: "s", follow: true }],
  [handleSessions, "/assign", { sessionId: "s", presetId: null }],
];
for (const failure of ["return", "throw"]) for (const [handler, path, body] of cases) {
  const state = initial(), before = structuredClone(state);
  let syncs = 0;
  const deps = { ...presets, ...selection, makeOverride, ctx: {}, PRESETS_PATH: "/presets", SECTIONS_PATH: "/sections", STATE_PATH: "/state", GLOBAL_PATH: "/global", ASSIGN_PATH: "/assign",
    readState: () => structuredClone(state),
    writeState: () => { if (failure === "throw") throw new Error("disk full"); return { ok: false, error: "disk full" }; },
    syncInjector: () => { syncs++; }, libraryOf: () => ({ has: id => id === "a" }),
    injector: { listSections: async () => ({ outcome: "ok", sections: [{ name: "identity", text: "native" }] }) },
    classifySession: () => "accept", diag: {}, jsonOf: (data, status = 200) => Response.json(data, { status }),
  };
  const url = new URL("http://localhost" + path);
  const response = await handler(new Request(url, { method: "POST", body: JSON.stringify(body) }), url, deps);
  const result = await response.json();
  eq(response.status, 500, `${failure} ${path} ${body.action ?? "assign/toggle"}`);
  eq(result.ok, false); eq(result.outcome, "state-write-failed");
  eq(state, before, "failed persistence preserves state"); eq(syncs, 0, "failed persistence never synchronizes runtime");
}
// Real file operations with a failure exactly at catalog commit.
for (const action of ["save", "none", "remove", "create"]) {
  const dir = mkdtempSync(join(tmpdir(), "dpe-write-failure-"));
  const catalogPath = join(dir, "catalog.json"), body = join(dir, "a.md");
  writeFileSync(catalogPath, JSON.stringify({ version: 1, prompts: [{ id: "a", mode: "append", file: "a.md" }] }));
  writeFileSync(body, "keep original");
  const before = readFileSync(catalogPath, "utf8");
  let failed = false;
  const store = createPromptStore({ baseDir: dir, catalogPath, io: { renameSync: (from, to) => {
    if (to === catalogPath && from.endsWith(".tmp") && !failed) { failed = true; throw new Error("catalog write denied"); }
    renameSync(from, to);
  } } });
  const result = action === "remove" ? store.remove("a") : store.save({ id: action === "create" ? "b" : "a", mode: action === "none" ? "none" : "append", text: "new" });
  eq(result.ok, false, action); eq(result.rolledBack, true);
  eq(readFileSync(body, "utf8"), "keep original"); eq(readFileSync(catalogPath, "utf8"), before);
  eq(existsSync(join(dir, "b.md")), false); eq(readdirSync(dir).sort(), ["a.md", "catalog.json"]);
}
// Deleting a personal body must also persist reference cleanup, or restore the body.
{
  const dir = mkdtempSync(join(tmpdir(), "dpe-delete-rollback-"));
  const catalogPath = join(dir, "catalog.json");
  writeFileSync(catalogPath, JSON.stringify({ prompts: [{ id: "a", mode: "append", file: "a.md" }] }));
  writeFileSync(join(dir, "a.md"), "keep original");
  const library = createPromptLibrary({ baseDir: dir, catalogPath });
  const store = createPromptStore({ baseDir: dir, catalogPath });
  let syncs = 0;
  const url = new URL("http://localhost/edit");
  const response = await handleLibrary(new Request(url, { method: "POST", body: JSON.stringify({ action: "delete", id: "a" }) }), url, {
    EDIT_PATH: "/edit", libraryOf: () => library, storeOf: () => store, diag: {},
    prunePresets: () => { throw new Error("state write denied"); }, syncInjector: () => { syncs++; },
    jsonOf: (data, status = 200) => Response.json(data, { status }),
  });
  eq(response.status, 500); eq((await response.json()).rolledBack, true); eq(syncs, 0);
  eq(library.resolve("a").text, "keep original");
}
// Successful preset deletion retains shared bodies; successful legacy switch actually persists.
{
  const dir = mkdtempSync(join(tmpdir(), "dpe-persist-success-"));
  const stateFile = join(dir, "state.json");
  const store = createStateStore({ stateFile, legacyStateFile: join(dir, "legacy.json") });
  store.writeState(initial(), { strict: true });
  let syncs = 0;
  const deps = { ...presets, ...selection, ...store, STATE_PATH: "/state", PRESETS_PATH: "/presets", ctx: {}, diag: {},
    syncInjector: () => { syncs++; }, jsonOf: (data, status = 200) => Response.json(data, { status }),
  };
  for (const enabled of [false, true]) {
    const url = new URL("http://localhost/state");
    eq((await handleState(new Request(url, { method: "POST", body: JSON.stringify({ enabled }) }), url, deps)).status, 200);
    eq(store.readState().global.enabled, enabled);
  }
  const url = new URL("http://localhost/presets");
  eq((await handlePresets(new Request(url, { method: "POST", body: JSON.stringify({ action: "delete", id: "p" }) }), url, deps)).status, 200);
  eq(store.readState().sectionOverrides.identity.text, "saved");
  eq(Object.keys(store.readState().presets), []);
  eq(syncs, 3);
}
// Existing corrupted data is never silently replaced with an empty configuration.
for (const bytes of ["{broken", "[]", '{"prompts":false}']) {
  const dir = mkdtempSync(join(tmpdir(), "dpe-corrupt-catalog-"));
  const catalogPath = join(dir, "catalog.json");
  writeFileSync(catalogPath, bytes);
  const store = createPromptStore({ baseDir: dir, catalogPath });
  eq(store.save({ id: "a", mode: "append", text: "new" }).ok, false);
  eq(readFileSync(catalogPath, "utf8"), bytes); eq(existsSync(join(dir, "a.md")), false);
}
for (const bytes of ["{broken", "[]", '{"presets":false}']) {
  const dir = mkdtempSync(join(tmpdir(), "dpe-corrupt-state-"));
  const stateFile = join(dir, "state.json");
  writeFileSync(stateFile, bytes);
  const store = createStateStore({ stateFile, legacyStateFile: join(dir, "legacy.json") });
  eq(store.writeState({ global: { enabled: false } }).ok, false);
  eq(readFileSync(stateFile, "utf8"), bytes);
}
// An unsuccessful restore retains usable backups and explicitly reports their paths.
{
  const dir = mkdtempSync(join(tmpdir(), "dpe-restore-failure-"));
  const catalogPath = join(dir, "catalog.json");
  writeFileSync(catalogPath, JSON.stringify({ prompts: [{ id: "a", mode: "append", file: "a.md" }] }));
  writeFileSync(join(dir, "a.md"), "original");
  const store = createPromptStore({ baseDir: dir, catalogPath, io: { renameSync: () => { throw new Error("file locked"); } } });
  const result = store.save({ id: "a", mode: "append", text: "changed" });
  eq(result.ok, false); eq(result.rolledBack, false);
  eq(result.restoreErrors.length, 2);
  for (const entry of result.restoreErrors) eq(existsSync(entry.backup), true);
}
// Persistence success plus runtime failure must remain a successful save with a warning.
{
  let state = initial();
  const url = new URL("http://localhost/global");
  const response = await handleState(new Request(url, { method: "POST", body: JSON.stringify({ enabled: false }) }), url, {
    GLOBAL_PATH: "/global", readState: () => structuredClone(state),
    writeState: patch => { Object.assign(state, patch); return { ok: true }; },
    syncInjector: () => { throw new Error("refresh failed"); }, diag: {},
    jsonOf: (data, status = 200) => Response.json(data, { status }),
  });
  eq(response.status, 200); const result = await response.json();
  eq(result.ok, true); eq(result.runtimeRefreshFailed, true); eq(state.global.enabled, false);
}
console.log(`持久化失败保护：${checks} assertions passed`);

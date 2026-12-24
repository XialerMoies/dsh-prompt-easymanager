import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
let count = 0;
for (const modern of [true, false]) {
  let factory, observe, box, nativeSlot = false;
  const calls = [];
  const row = { querySelector() { return box?.isConnected ? box : null; }, appendChild(node) { box = node; } };
  const document = {
    body: {}, defaultView: { MutationObserver: class { constructor(cb) { observe = cb; } observe() {} } },
    querySelector(selector) { if (selector.includes("conversation.hero.options")) return nativeSlot ? {} : null; return selector.includes("data-pm-hero-preset") ? box?.isConnected ? box : null : { parentElement: row }; },
    createElement() { return { isConnected: true, style: {}, setAttribute() {} }; },
  };
  runInNewContext(readFileSync(new URL("../client.host-dom.js", import.meta.url), "utf8"), {
    window: { __ModuleLoader__: { load(reg) { factory = reg.factory; } } }, console: { info() {}, error(message) { throw new Error(message); } },
  });
  const mod = factory((id) => {
    if (id === "react") return { createElement: (type, props) => ({ type, props }) };
    if (id === "react-dom/client") { if (!modern) throw new Error("old host"); return { createRoot: () => ({ render: () => calls.push("render"), unmount: () => calls.push("unmount") }) }; }
    if (id === "react-dom") return modern ? {} : { render: () => calls.push("render"), unmountComponentAtNode: () => calls.push("unmount") };
    throw new Error(id);
  });
  const picker = { create: () => ({ HeroPresetChip() {} }) };
  mod.create({ document, pluginId: "test", chunkApi: {}, loadPicker: async () => picker, loadPickerShared: async () => ({}), loadPickerSession: async () => ({}), loadPickerHero: async () => ({}) }).patchHeroPreset();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.deepEqual(calls, ["render"], `mount on ${modern ? "modern" : "legacy"} host`); count++;
  box.isConnected = false;
  observe();
  assert.equal(calls[1], "unmount", "detached root released"); count++;
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.deepEqual(calls, ["render", "unmount", "render"], "remount on next hero"); count++;
  box.isConnected = false; nativeSlot = true; observe();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.deepEqual(calls, ["render", "unmount", "render", "unmount"], "native session hero slot suppresses global fallback"); count++;
}
console.log(`Hero React compatibility: ${count} assertions passed`);

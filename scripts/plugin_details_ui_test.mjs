import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createClientSandbox } from "./lib/client-loader.mjs";

const ID = "dsh-prompt-easymanager";
let checks = 0;
const eq = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };
const own = { kind: "bundle", pkg: { name: ID, rows: [
  { rowId: ID, moduleName: ID, enabled: true },
  { rowId: "em-behavior", moduleName: ID + "/capabilities", enabled: false },
  { rowId: "em-patches", moduleName: ID + "/strong", enabled: false },
] } };
let factory, pendingEffect, marker;
const react = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter(v => v != null) }),
  useRef: () => ({ current: marker }),
  useLayoutEffect: effect => { pendingEffect = effect; },
};
const document = { documentElement: { lang: "zh-CN" } };
runInNewContext(readFileSync(new URL("../client.plugin-details.js", import.meta.url), "utf8"), {
  window: { __ModuleLoader__: { load: reg => { factory = reg.factory; } } }, document,
});
const { PluginDetails } = factory(() => react).create();
function descendants(tree, type) {
  if (!tree || typeof tree !== "object") return [];
  return [...(tree.type === type ? [tree] : []), ...tree.children.flatMap(child => descendants(child, type))];
}
const text = tree => typeof tree === "string" ? tree : tree?.children?.map(text).join("") || "";
function nativeFixture({ title = "提示词管理", hasRows = true, simpleHeading = true } = {}) {
  const attrs = new Map([["data-plugin-detail", ID]]);
  const node = { nodeType: 3, nodeValue: title };
  const heading = { childNodes: simpleHeading ? [node] : [node, {}], firstChild: node };
  // 宿主标题和控件保持原样；适配只设置自身的作用域标记。
  const controls = [{ checked: true }, { checked: false }, { checked: false }];
  const root = {
    controls,
    querySelector: selector => selector === "[data-plugin-rows]" ? (hasRows ? {} : null) : heading,
    getAttribute: name => attrs.get(name) ?? null,
    setAttribute: (name, value) => attrs.set(name, value),
    removeAttribute: name => attrs.delete(name),
  };
  return { root, node, marker: { closest: () => root }, attrs, controls };
}

const fixture = nativeFixture();
marker = fixture.marker;
const tree = PluginDetails({ subject: own });
const cleanup = pendingEffect();
eq(fixture.node.nodeValue, "提示词管理", "native bundle heading is retained");
eq(fixture.root.getAttribute("data-em-details"), "compact", "native presentation is opt-in and scoped");
eq(descendants(tree, "summary").map(text), [], "no technical information disclosure");
eq(descendants(tree, "details").length, 0, "no hidden technical details section");
eq(descendants(tree, "code").map(text), [], "no duplicate module identifiers are added");
eq(tree.type, "style", "presentation contribution adds no visible layout");
eq(descendants(tree, "button").length + descendants(tree, "input").length, 0, "no replacement activation controls");
eq(fixture.root.controls, fixture.controls, "host owns the original controls");
cleanup();
eq(fixture.node.nodeValue, "提示词管理", "unmount leaves the native title unchanged");
eq(fixture.root.getAttribute("data-em-details"), null, "unmount removes scoped adaptation");

for (const subject of [undefined, { kind: "bundle", pkg: { name: "other" } }, { ...own, kind: "row" }]) {
  eq(PluginDetails({ subject }), null, "other plugin and row pages remain native");
  eq(pendingEffect(), undefined, "unrelated subjects do not touch DOM");
}
for (const options of [{ hasRows: false }, { simpleHeading: false }]) {
  const changed = nativeFixture(options); marker = changed.marker;
  PluginDetails({ subject: own });
  eq(pendingEffect(), undefined, "unknown host markup is left alone");
  eq(changed.node.nodeValue, "提示词管理", "unknown markup keeps its heading");
  eq(changed.root.getAttribute("data-em-details"), null, "unknown markup keeps native technical lines");
}
marker = { closest: () => null };
PluginDetails({ subject: own });
eq(pendingEffect(), undefined, "a detached contribution is harmless");
marker = fixture.marker;
PluginDetails({ subject: own });
const cleanupAfterNavigation = pendingEffect();
fixture.attrs.set("data-plugin-detail", "other"); fixture.node.nodeValue = "Other plugin";
cleanupAfterNavigation();
eq(fixture.node.nodeValue, "Other plugin", "navigation cleanup does not overwrite another plugin title");
eq(fixture.root.getAttribute("data-em-details"), null, "navigation leaves no stale scope flag");
fixture.attrs.set("data-plugin-detail", ID);
PluginDetails({ subject: own });
const cleanupAfterHostUpdate = pendingEffect(); fixture.node.nodeValue = "New host heading";
cleanupAfterHostUpdate();
eq(fixture.node.nodeValue, "New host heading", "cleanup preserves a later host update");
document.documentElement.lang = "en";
eq(descendants(PluginDetails({ subject: own }), "summary").map(text), [], "English page also omits technical disclosure");

// 实际执行入口注册；旧宿主缺少槽位时也不能拖垮管理页。
for (const slotAvailable of [true, false]) {
  const registrations = new Map();
  const sandbox = createClientSandbox({ react, reactDom: {} }, { document: { body: null } });
  const { mod } = sandbox.load();
  mod.apply({ slots: {
    inject: (name, cb) => { if (!slotAvailable && name === "plugins.detail.section") throw new Error("unknown slot"); cb(); },
    register: (spec, component) => registrations.set(spec.name, component),
  } });
  eq(registrations.has("main"), true, "main page remains registered");
  eq(registrations.has("plugins.detail.section"), slotAvailable, "native details contribution is optional");
  if (slotAvailable) {
    const Slot = registrations.get("plugins.detail.section");
    eq(Slot({ subject: { kind: "bundle", pkg: { name: "other" } } }), null, "unrelated plugin does not even load the chunk");
    eq(typeof Slot({ subject: own }).type, "function", "owned bundle gets a separate component lifecycle");
  }
}
await Promise.resolve();
console.log(`Plugin details UI: ${checks} assertions passed`);

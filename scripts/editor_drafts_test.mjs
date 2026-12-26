import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

let checks = 0;
const eq = (actual, expected, why) => { assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, why); checks++; };
function hooks() {
  let cells = [], cursor = 0, pending = [], cleanup = [];
  const React = {
    createElement(type, props, ...children) { return { type, props: props || {}, children: children.flat(Infinity) }; },
    useState(initial) { const i = cursor++; if (!(i in cells)) cells[i] = typeof initial === "function" ? initial() : initial; return [cells[i], next => { cells[i] = typeof next === "function" ? next(cells[i]) : next; }]; },
    useRef(initial) { const i = cursor++; if (!(i in cells)) cells[i] = { current: initial }; return cells[i]; },
    useCallback(fn) { cursor++; return fn; },
    useEffect(fn, deps) { const i = cursor++; const old = cells[i]; if (!old || deps.some((v, n) => v !== old[n])) { cells[i] = deps; pending.push(() => { if (cleanup[i]) cleanup[i](); cleanup[i] = fn(); }); } },
  };
  return { React, render(fn) { cursor = 0; const result = fn(); pending.splice(0).forEach(fn => fn()); return result; },
    unmount() { cleanup.forEach(fn => fn && fn()); cells = []; cleanup = []; pending = []; } };
}
const h = hooks();
let modelFactory, actionsFactory;
const requests = [];
const context = { window: { __ModuleLoader__: { load(reg) { if (reg.chunk === "client.editor.model.js") modelFactory = reg.factory; else actionsFactory = reg.factory; } } },
  setTimeout, clearTimeout, fetch(url, options) { return new Promise(resolve => requests.push({ url, body: options.body && JSON.parse(options.body), reply: body => resolve({ ok: true, json: async () => body }) })); } };
for (const file of ["client.editor.actions.js", "client.editor.model.js"]) runInNewContext(readFileSync(new URL("../" + file, import.meta.url), "utf8"), context);
const api = { route: { ROUTE_EDIT: "/library", ROUTE_PRESETS: "/presets", ROUTE_SECTIONS: "/sections" } };
const actions = actionsFactory().create(api);
const box = modelFactory(() => h.React).create(api, actions);
const render = () => h.render(box.useEditorModel);
const settle = async () => { for (let n = 0; n < 15; n++) await Promise.resolve(); };
let m = render();
m.setEditingPresetId("a"); m.setPresetEditRevision("preset-old");
m.presetBaselineRef.current = { name: "A", prompts: ["original"], controlsView: { revision: "body-old", options: {}, text: { head: "", tail: "" }, status: "generated" } };
m.setPresetDraft(["original", "draft"]); m.setPresetSelection({ listed: ["rewrite"], excluded: [], sections: {}, known: [] });
m.setRenaming(true); m.setRenameDraft("未保存名称");
m.setEdit({ id: "p", text: "未保存个人正文", revision: "library-old" });
m.sectionsStateRef.current = { rewriteRevisions: { system: "rewrite-old" } };
m.setSectionDrafts({ system: "未保存改写" });
m.setControlsDraft({ mode: "custom", text: { head: "自定义 {{原样}}", tail: "" }, expectedRevision: "body-old" });
m = render(); h.unmount();
m = render();
eq(m.presetDraft, ["original", "draft"], "离开整个面板后恢复预设勾选草稿");
eq(m.renameDraft, "未保存名称", "恢复尚未提交的预设名称");
eq(m.edit.text, "未保存个人正文", "恢复个人提示词编辑");
eq(m.sectionDrafts, { system: "未保存改写" }, "恢复系统改写编辑");
eq(m.controlsDraft.text.head, "自定义 {{原样}}", "恢复自定义正文并保留占位符");
eq(m.presetEditRevision, "preset-old", "恢复原始预设版本，不能重新读取后偷偷抬高版本");
eq(m.sectionBaselinesRef.current.system, "rewrite-old", "恢复原始改写版本");
eq(m.presetBaselineRef.current.controlsView.revision, "body-old", "恢复原始正文版本");

const pending = m.stageControls({ mode: "generated", options: { role: "等待生成" } });
const oldPreview = requests.findLast(r => r.body && r.body.action === "controls-preview");
m = render(); h.unmount(); m = render();
const newPreview = requests.findLast(r => r.body && r.body.action === "controls-preview");
assert.notEqual(newPreview, oldPreview, "恢复尚未完成的生成预览"); checks++;
newPreview.reply({ text: { head: "最新生成", tail: "" } }); await settle(); m = render();
eq(m.controlsDraft.pending, false, "返回后生成完成，不会一直禁用保存");
eq(m.controlsDraft.expectedRevision, "body-old", "恢复预览沿用草稿开始时的版本");
oldPreview.reply({ text: { head: "旧响应", tail: "" } }); await pending; m = render();
eq(m.controlsDraft.text.head, "最新生成", "离开前的迟到响应不能覆盖恢复的草稿");
m.setControlsDraft(null); m.setPresetDraft(["saved"]); m.setEdit(null); m.setSectionDrafts({}); m.setRenaming(false); m = render(); h.unmount(); m = render();
eq(m.controlsDraft, null, "已保存或取消的草稿不会复活");
eq(m.sectionDrafts, {}, "已取消的改写不会复活");
h.unmount();

// Runtime settings have their own model and must retain the first edit revision.
const capHooks = hooks();
let capFactory;
const capCalls = [];
const capListeners = new Map();
runInNewContext(readFileSync(new URL("../client.editor.capabilities.js", import.meta.url), "utf8"), {
  window: { addEventListener(name, fn) { capListeners.set(fn, name); }, removeEventListener(name, fn) { capListeners.delete(fn); }, __ModuleLoader__: { load(reg) { capFactory = reg.factory; } } },
  setTimeout, clearTimeout,
  fetch(url, options) { capCalls.push({ url, body: options.body && JSON.parse(options.body) }); return Promise.resolve({ ok: true, json: async () => url === "/caps" ? { settingsRevision: capRevision, capabilities: { toolText: false }, rows: [] } : {} }); },
});
let capRevision = "settings-old";
const capBox = capFactory(() => capHooks.React).create({ ui: new Proxy({}, { get: (_, key) => key }), style: new Proxy({}, { get: () => ({}) }), routes: { capabilities: "/caps", patch: "/patch" } });
const capRender = () => capHooks.render(capBox.CapabilitiesBlock);
const nodes = tree => tree && typeof tree === "object" ? [tree, ...(tree.children || []).flatMap(nodes)] : [];
let capTree = capRender(); await settle(); capTree = capRender();
nodes(capTree).find(node => node.type === "Switch" && node.props.label === "调整工具描述中的审批话术").props.onChange();
capTree = capRender(); capHooks.unmount(); capRevision = "settings-new";
let warned = false;
for (const [fn, name] of capListeners) if (name === "beforeunload") fn({ preventDefault() { warned = true; } });
eq(warned, true, "运行能力草稿在后台时仍提醒刷新或关闭");
capTree = capRender(); await settle(); capTree = capRender();
eq(nodes(capTree).find(node => node.type === "Switch" && node.props.label === "调整工具描述中的审批话术").props.checked, true, "返回运行能力区域后保留开关草稿");
nodes(capTree).find(node => node.type === "ActionButton" && node.children.includes("保存")).props.onClick();
eq(capCalls.findLast(call => call.body).body.revision, "settings-old", "运行能力刷新不把草稿套到新版本上覆盖他人修改");
await settle(); capTree = capRender(); capHooks.unmount();

const pageHooks = hooks(), pageListeners = new Map();
let pageFactory;
runInNewContext(readFileSync(new URL("../client.page.js", import.meta.url), "utf8"), {
  window: { addEventListener(name, fn) { pageListeners.set(fn, name); }, removeEventListener(name, fn) { pageListeners.delete(fn); }, __ModuleLoader__: { load(reg) { pageFactory = reg.factory; } } },
});
const pageBox = pageFactory(() => pageHooks.React).create({ ui: { ActionButton: "button", Modal: "dialog", Input: "input" }, style: {} });
const pageModel = { controlsDraft: { mode: "custom" }, presetsData: { presets: [] }, sectionDrafts: {} };
const renderPage = () => pageHooks.render(() => pageBox.ManagementPage({ model: pageModel }));
renderPage(); pageHooks.unmount(); warned = false;
for (const [fn, name] of pageListeners) if (name === "beforeunload") fn({ preventDefault() { warned = true; } });
eq(warned, true, "提示词草稿在后台时仍提醒刷新或关闭");
pageModel.controlsDraft = null; renderPage(); warned = false;
for (const [fn, name] of pageListeners) if (name === "beforeunload") fn({ preventDefault() { warned = true; } });
eq(warned, false, "取消后移除未保存提醒的条件");
eq(pageListeners.size, 1, "反复进入面板只保留一个关闭提醒监听");
pageModel.controlsDraft = { mode: "custom" };
pageModel.editingPresetId = "a";
pageModel.renameDraft = "";
let resetTarget;
pageModel.selectPreset = id => { resetTarget = id; pageModel.controlsDraft = null; };
let pageTree = renderPage();
nodes(pageTree).find(node => node.type === "button" && node.props.className === "dpe-preset-list-select").props.onClick();
pageTree = renderPage();
const resetDialog = nodes(pageTree).find(node => node.type === "dialog");
eq(resetDialog.props.open, true, "切换预设前先确认脏草稿，不静默放弃");
eq(resetDialog.props.closeLabel, "关闭", "确认框关闭按钮有可访问名称");
eq(!!pageModel.controlsDraft, true, "打开确认框保留草稿");
nodes(resetDialog).find(node => node.type === "button" && node.children.includes("放弃修改")).props.onClick();
pageTree = renderPage();
eq(resetTarget, null, "确认后切换到原生选项");
eq(nodes(pageTree).some(node => node.type === "dialog"), false, "放弃后关闭确认框");
eq(pageModel.controlsDraft, null, "确认放弃后清除常用设置草稿");
pageHooks.unmount();

// A new module instance represents a real reload, not just React unmounting.
const storage = new Map();
let draftsFactory;
runInNewContext(readFileSync(new URL("../client.drafts.js", import.meta.url), "utf8"), {
  window: { sessionStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) }, __ModuleLoader__: { load(reg) { draftsFactory = reg.factory; } } },
});
api.drafts = draftsFactory().create();
let coldHooks, coldBox;
const coldReload = () => { coldHooks = hooks(); coldBox = modelFactory(() => coldHooks.React).create(api, actions); return coldRender(); };
const coldRender = () => coldHooks.render(coldBox.useEditorModel);
m = coldReload();
eq(storage.size, 0, "干净页面不持久化为草稿");
m.setEdit({ id: "cold", text: "刷新后仍在", revision: "prompt-before-reload" });
m.sectionsStateRef.current = { rewriteRevisions: { section: "section-before-reload" } };
m.setSectionDrafts({ section: "系统草稿" });
m.setEditingPresetId("a"); m.setPresetEditRevision("preset-before-reload");
m.presetBaselineRef.current = { name: "A", prompts: ["one"], selection: {} };
m.setPresetDraft(["one", "two"]); m = coldRender(); coldHooks.unmount();
const coldRequestStart = requests.length;
m = coldReload();
eq(m.edit.text, "刷新后仍在", "冷重载从浏览器恢复个人正文");
eq(m.edit.revision, "prompt-before-reload", "冷重载保留个人正文原始版本");
eq(m.sectionBaselinesRef.current.section, "section-before-reload", "冷重载保留改写原始版本");
eq(m.presetEditRevision, "preset-before-reload", "冷重载保留预设原始版本");
eq(m.sections, null, "冷恢复不拿缓存冒充宿主段落");
for (const pending of requests.slice(coldRequestStart)) {
  if (pending.url === "/presets") pending.reply({ presets: [{ id: "a", name: "Changed elsewhere", revision: "preset-new", prompts: ["remote"] }], global: { presetId: "a" } });
  else if (pending.url === "/sections") pending.reply({ outcome: "ok", sections: [], rewriteRevisions: { section: "section-new" } });
  else if (pending.url === "/library") pending.reply({ prompts: [], categories: [] });
}
await settle(); m = coldRender();
eq(m.presetEditRevision, "preset-before-reload", "重载获取新服务器版本后仍保留草稿初始版本");
eq(m.sectionBaselinesRef.current.section, "section-before-reload", "重新读取不会抬高改写草稿版本");
eq(m.presetDraft, ["one", "two"], "远程变化不会覆盖恢复的勾选");
eq(m.edit.text, "刷新后仍在", "重新读取列表后保留正文草稿");
m.setEdit(null); m.setSectionDrafts({}); m.setPresetDraft(["one"]); m = coldRender();
eq(storage.size, 0, "保存或取消后移除浏览器草稿"); coldHooks.unmount();
m = coldReload(); eq(m.edit, null, "冷重载不会复活已清除草稿"); coldHooks.unmount();
storage.set("dpe:drafts:v1:editor", JSON.stringify({ schema: 1, at: Date.now(), value: { values: null } }));
m = coldReload(); eq(m.edit, null, "损坏的草稿结构不影响打开页面"); coldHooks.unmount();
storage.set("dpe:drafts:v1:editor", JSON.stringify({ schema: 1, at: Date.now() - 8 * 86400000, value: {} }));
eq(api.drafts.read("editor"), null, "超过七天的草稿不恢复");
storage.set("dpe:drafts:v1:editor", "broken json"); eq(api.drafts.read("editor"), null, "JSON 损坏不抛出");
eq(typeof api.drafts.write("editor", { text: "x".repeat(2100000) }), "string", "超容量给出保存提醒");
const capApi = { drafts: api.drafts, ui: new Proxy({}, { get: (_, key) => key }), style: new Proxy({}, { get: () => ({}) }), routes: { capabilities: "/caps", patch: "/patch" } };
capRevision = "settings-cold-old";
let coldCapBox = capFactory(() => capHooks.React).create(capApi);
const renderColdCaps = () => capHooks.render(coldCapBox.CapabilitiesBlock);
capTree = renderColdCaps(); await settle(); capTree = renderColdCaps();
nodes(capTree).find(node => node.type === "Switch" && node.props.label === "调整工具描述中的审批话术").props.onChange();
capTree = renderColdCaps(); capHooks.unmount();
capRevision = "settings-cold-new";
coldCapBox = capFactory(() => capHooks.React).create(capApi);
capTree = renderColdCaps(); await settle(); capTree = renderColdCaps();
eq(nodes(capTree).find(node => node.type === "Switch" && node.props.label === "调整工具描述中的审批话术").props.checked, true, "运行参数冷重载恢复草稿");
nodes(capTree).find(node => node.type === "ActionButton" && node.children.includes("保存")).props.onClick();
eq(capCalls.findLast(call => call.body).body.revision, "settings-cold-old", "运行参数冷重载后提交原始版本");
await settle(); capTree = renderColdCaps();
eq(api.drafts.read("capabilities"), null, "运行参数保存后清除浏览器草稿"); capHooks.unmount();
console.log(`主面板草稿保留：${checks} assertions passed`);

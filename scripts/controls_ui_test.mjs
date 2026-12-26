import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
let count = 0;
const eq = (a, b, label) => { assert.deepEqual(a, b, label); count++; };
let factory, cells = [], cursor = 0;
const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
  useState(value) { const i = cursor++; if (!(i in cells)) cells[i] = value; return [cells[i], (next) => { cells[i] = typeof next === "function" ? next(cells[i]) : next; }]; },
  useRef(value) { const i = cursor++; if (!(i in cells)) cells[i] = { current: value }; return cells[i]; }, useEffect() {},
};
runInNewContext(readFileSync(new URL("../client.page.controls.js", import.meta.url), "utf8"), { window: { __ModuleLoader__: { load: (reg) => { factory = reg.factory; } } } });
const Button = () => {}, Checkbox = () => {}, Modal = () => {}, Input = () => {};
const ui = factory(() => React).create({ ui: { ActionButton: Button, Checkbox, Modal, Input }, style: { STATUS_LINE: {}, PRE: {}, FORM_TEXTAREA: {} } });
let value = { options: { proactive: false }, mode: "generated", text: { head: "", tail: "" }, expectedRevision: "baseline" };
const staged = [];
const m = { controlsValue: () => value, stageControls: (patch) => staged.push(patch), previewControls: async () => ({ text: { head: "generated", tail: "" } }), editingPresetId: "a" };
const render = (area = "work") => { cursor = 0; return ui.ControlsBlock({ model: m, area, onOpenSystem() {} }); };
const find = (tree, predicate) => { if (!tree || typeof tree !== "object") return null; if (predicate(tree)) return tree; for (const child of tree.children || []) { const found = find(child, predicate); if (found) return found; } return null; };
const button = (tree, text) => find(tree, (el) => el.type === Button && el.children.includes(text));
let tree = render();
eq(!!find(tree, el => el.props["aria-label"] === "工作角色"), true, "同一常用设置页同时提供工作选项和身份字段");
const flatten = el => !el || typeof el !== "object" ? [] : [el, ...(el.children || []).flatMap(flatten)];
eq(flatten(tree).filter(el => el.type === "details").length, 1, "工作与身份共用一个正文编辑区");
find(tree, (el) => el.type === Checkbox && el.props.label === "主动推进").props.onChange(true);
eq(staged[0].options.proactive, true, "使用宿主onChange事件修改草稿");
button(tree, "自定义正文").props.onClick();
eq(staged[1].mode, "custom", "手改时明确进入自定义态");
value = { ...value, mode: "custom", text: { head: "keep {{literal}}", tail: "tail" } };
tree = render();
eq(find(tree, (el) => el.type === Checkbox && el.props.label === "主动推进").props.disabled, true, "自定义态不允许选项隐式覆盖");
eq(find(tree, (el) => el.type === Checkbox && el.props.label === "使用常用设置").props.disabled, undefined, "自定义态仍可停用，不必覆盖正文");
find(tree, (el) => el.type === "textarea" && el.props["aria-label"] === "自定义头部正文").props.onChange({ target: { value: "manual" } });
eq(staged[2].text.head, "manual", "自定义全文不丢失");
button(tree, "恢复按选项生成…").props.onClick();
await Promise.resolve(); tree = render();
eq(!!find(tree, (el) => el.type === Modal), true, "恢复前先打开对照");
eq(JSON.stringify(tree).includes("keep {{literal}}"), true, "对照保留原正文");
eq(JSON.stringify(tree).includes("generated"), true, "对照显示生成正文");
button(tree, "取消").props.onClick();
eq(staged.length, 3, "取消对照不修改草稿");
button(render(), "恢复按选项生成…").props.onClick(); await Promise.resolve();
button(render(), "使用生成结果").props.onClick();
eq(staged[3].mode, "generated", "确认恢复仍只修改草稿");
value = { ...value, unknown: true, reason: "newer" };
tree = render();
eq(button(tree, "自定义正文"), null, "未知版本禁止生成或编辑结构化正文");
eq(find(tree, (el) => el.type === Checkbox).props.disabled, true, "未知版本选项只读");

// Request races are tested against the actual stable action module.
let actionsFactory;
const waiting = [], calls = [];
const s = { mountedRef: { current: true }, controlsDraft: null, editingPresetId: "a", presetEditRevision: "preset-base", presetBaselineRef: { current: { controlsView: { revision: "body-base", generatorVersion: 2, options: {}, text: { head: "", tail: "" }, status: "generated" } } }, presetsData: { presets: [] } };
for (const field of ["ControlsDraft", "Err", "PresetsBusy", "EditingPresetId", "PresetEditRevision", "PresetDraft", "PresetSelection", "PresetName", "Renaming", "RenameDraft"]) s["set" + field] = (v) => { s[field[0].toLowerCase() + field.slice(1)] = v; };
runInNewContext(readFileSync(new URL("../client.editor.actions.js", import.meta.url), "utf8"), {
  window: { __ModuleLoader__: { load(reg) { actionsFactory = reg.factory; } } },
  fetch(url, options) { calls.push(JSON.parse(options.body)); return new Promise((resolve) => waiting.push((body, status = 200) => resolve({ ok: status < 400, status, json: async () => body }))); },
});
const actions = actionsFactory().create({ route: { ROUTE_PRESETS: "/presets" } }).createActions(() => s);
eq(actions.controlsValue().generatorVersion, 2, "页面使用服务端给出的生成器版本");
const first = actions.stageControls({ options: { role: "old" } });
const second = actions.stageControls({ options: { role: "latest" } });
eq(calls.every((c) => c.action === "controls-preview"), true, "选项变化只有预览无保存");
eq(s.controlsDraft.pending, true, "预览期间阻止保存");
eq(await actions.doPreset({ action: "update", id: "a" }), null, "预览未完成不提交");
waiting[1]({ text: { head: "latest", tail: "" } }); await second;
waiting[0]({ text: { head: "old", tail: "" } }); await first;
eq(s.controlsDraft.text.head, "latest", "较旧预览不覆盖最新输入");
eq(s.controlsDraft.expectedRevision, "body-base", "保留开始编辑时的正文版本");
s.presetBaselineRef.current.controlsView.revision = "refreshed";
eq(actions.controlsValue().expectedRevision, "body-base", "后台刷新不偷偷刷新草稿版本");
const turnOff = actions.stageControls({ enabled: false });
waiting[2]({ text: { head: "latest", tail: "" } }); await turnOff;
const editWhileOff = actions.stageControls({ options: { role: "disabled edit" } });
waiting[3]({ text: { head: "disabled edit", tail: "" } }); await editWhileOff;
eq(s.controlsDraft.enabled, false, "停用后编辑选项保持停用");
eq(s.controlsDraft.mode, "generated", "停用不会锁入自定义模式");
const pending = actions.stageControls({ options: { concise: true } });
actions.selectPreset(null);
waiting[4]({ text: { head: "late", tail: "" } }); await pending;
eq(s.controlsDraft, null, "切换预设后丢弃旧预览响应");
const failed = actions.stageControls({ options: {} });
// Native baseline without server view cannot stage a request.
eq(await failed, null, "原生基线未读取完不伪造版本");
let comboFactory;
runInNewContext(readFileSync(new URL("../client.editor.combo.js", import.meta.url), "utf8"), { window: { __ModuleLoader__: { load(reg) { comboFactory = reg.factory; } } } });
const combo = comboFactory(() => React).create({ ui: new Proxy({}, { get: (_, key) => key }), style: new Proxy({}, { get: () => ({}) }), route: {}, preset: { isNativePreset: p => !p, mergeEquivalentPresets: p => p, presetLabelOf: p => p?.name, presetDisplayLabel: p => p?.name } });
const selectionProps = { layout: "selection", prompts: [{ id: "managed", name: "受管正文", mode: "append", tokens: 1 }, { id: "ordinary", name: "普通正文", mode: "append", tokens: 1 }], editingPresetId: "a", presetDraft: ["managed"], presetsData: { presets: [{ id: "a", name: "A", prompts: ["managed"], controls: { version: 1, generatorVersion: 1, bindings: { head: { id: "managed" } } } }], global: {} } };
cursor = 0;
const onlyManaged = combo.ComboBlock(selectionProps);
eq(JSON.stringify(onlyManaged).includes("个人提示词（未选择）"), true, "个人清单数量不包含常用设置正文");
eq(flatten(onlyManaged).some(el => el.props.label === "受管正文"), false, "常用设置正文不在普通清单中反复勾选");
cursor = 0;
eq(JSON.stringify(combo.ComboBlock({ ...selectionProps, presetDraft: ["managed", "ordinary"] })).includes("个人提示词（已选择 1 条）"), true, "普通清单只统计可见的所选条目");
const currentProps = structuredClone(selectionProps);
currentProps.presetsData.presets[0].controls.generatorVersion = 2;
cursor = 0;
const currentManaged = combo.ComboBlock(currentProps);
eq(flatten(currentManaged).some(el => el.props.label === "受管正文"), false, "新版受管正文仍不进入普通清单");
eq(JSON.stringify(currentManaged).includes("个人提示词（未选择）"), true, "新版设置正文不影响个人提示词计数");
console.log(`常用设置界面与请求：${count} assertions passed`);

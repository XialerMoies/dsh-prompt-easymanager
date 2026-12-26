import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { deliveryTemplate } from "./lib/prompt-templates.mjs";
import { serializePresetBundle, parsePresetBundle } from "./lib/preset-transfer.mjs";
import { planPresetImport } from "./lib/preset-import.mjs";

let count = 0;
const eq = (a, b, label) => { assert.deepEqual(a, b, label); count++; };
const react = {
  createElement(type, props, ...children) {
    const next = { ...props, children: children.flat(Infinity) };
    return typeof type === "function" ? type(next) : { type, props: next };
  },
  useState: initial => [initial, () => {}], useEffect() {},
};
const api = { ui: new Proxy({}, { get: (_, key) => String(key) }), style: new Proxy({}, { get: () => ({}) }), tokens: n => n, mode: { append: "追加", none: "不注入" } };
api.route = {};
api.preset = { isNativePreset: p => !p, mergeEquivalentPresets: p => p, presetLabelOf: p => p?.name, presetDisplayLabel: p => p?.name };
function load(name) {
  let factory;
  runInNewContext(readFileSync(new URL("../" + name, import.meta.url), "utf8"), { window: { __ModuleLoader__: { load: value => { factory = value.factory; } } } });
  return factory(() => react).create(api);
}
const nodes = (tree) => {
  if (!tree || typeof tree !== "object") return [];
  return [tree, ...Object.values(tree.props || {}).flatMap(value => Array.isArray(value) ? value.flatMap(nodes) : typeof value === "object" ? nodes(value) : [])];
};
const text = tree => JSON.stringify(tree);
const library = load("client.editor.library.js");
let edit = { isNew: true, id: "new-head", name: "头部测试", description: "", category: "identity", mode: "append", position: "head", order: 20, text: "{{literal}}" };
let payload;
const props = () => ({ edit, prompts: [], builtinCategories: [], customCategories: [], closedCats: [], busy: false, setEdit(value) { edit = typeof value === "function" ? value(edit) : value; }, send(value) { payload = value; } });
let tree = library.LibraryBlock(props());
let position = nodes(tree).find(node => node.type === "Menu" && node.props.items?.some(item => item.id === "tail"));
eq(Boolean(position), true, "编辑表单使用原生菜单选择头尾位置");
eq(position.props.anchor.props["aria-label"], "提示词注入位置");
position.props.onSelect("tail");
eq(edit.position, "tail", "位置菜单修改草稿");
tree = library.LibraryBlock(props());
eq(nodes(tree).find(node => node.type === "Input" && node.props.type === "number").props.disabled, true, "头尾禁用无效的 order 输入");
nodes(tree).find(node => node.type === "ActionButton" && node.props.variant === "primary").props.onClick();
eq(payload.prompt.position, "tail", "保存把位置传给后端");
eq(payload.prompt.text, "{{literal}}", "编辑器不改变原始花括号");
position = nodes(tree).find(node => node.type === "Menu" && node.props.items?.some(item => item.id === "tail"));
position.props.onSelect("ordered");
eq(nodes(library.LibraryBlock(props())).find(node => node.type === "Input" && node.props.type === "number").props.disabled, false, "恢复普通排序时启用 order");

const transfer = load("client.editor.transfer.js");
const template = deliveryTemplate(); template.preset.prompts = template.prompts.map(p => p.id);
const markdown = serializePresetBundle(template), parsed = parsePresetBundle(markdown);
const plan = planPresetImport(parsed, { presets: {}, sectionOverrides: {}, assignments: {}, global: { enabled: false, presetId: null } }, { raw: () => [] });
const preview = { source: "template", markdown, draftName: parsed.preset.name, choices: {}, dirty: false, data: plan.preview };
let committed = false;
tree = transfer.ImportPanel({ preview, busy: false, commitImport(value) { committed = value === preview; }, setPreview() {}, cancelImport() {}, previewImport() {} });
eq(text(tree).includes("模板预览"), true);
eq(text(tree).includes("系统提示词头部"), true, "预览展示位置而非误导性的 order");
eq(text(tree).includes("系统提示词尾部"), true);
eq(committed, false, "预览不创建数据");
nodes(tree).find(node => node.type === "ActionButton" && node.props.children.includes("创建预设")).props.onClick();
eq(committed, true, "明确确认后才创建模板预设");
const combo = load("client.editor.combo.js");
let selectedTemplate;
tree = combo.ComboBlock({ presetsData: { presets: [], global: {} }, prompts: [], presetDraft: [], previewTemplate: id => { selectedTemplate = id || "delivery"; } });
const menu = nodes(tree).find(node => node.type === "Menu" && node.props.items?.some(item => item.id === "__template"));
for (const [itemId, templateId] of [["__template-base", "base"], ["__template", "delivery"], ["__template-identity", "identity"], ["__template-environment", "environment"]]) {
  eq(menu.props.items.some(item => item.id === itemId && !item.disabled), true, "可用模板出现在原生更多菜单中");
  menu.props.onSelect(itemId);
  eq(selectedTemplate, templateId, "菜单把对应模板标识传给预览动作");
}
const baseButton = nodes(tree).find(node => node.type === "ActionButton" && node.props.children.includes("创建基础预设"));
eq(Boolean(baseButton), true, "无预设时直接提供基础预设入口");
baseButton.props.onClick(); eq(selectedTemplate, "base", "快捷入口先预览基础预设");
let deferredBase;
selectedTemplate = null;
tree = combo.ComboBlock({ layout: "manager", presetsData: { presets: [], global: {} }, prompts: [], presetDraft: [], previewTemplate: id => { selectedTemplate = id; }, onBeforeTransfer: action => { deferredBase = action; return true; } });
nodes(tree).find(node => node.type === "ActionButton" && node.props.children.includes("创建基础预设")).props.onClick();
eq(selectedTemplate, null, "基础预设快捷入口遵守未保存草稿保护");
deferredBase(); eq(selectedTemplate, "base", "处理草稿后才进入预览");
tree = combo.ComboBlock({ layout: "manager", presetsData: { presets: [{ id: "mine", name: "已有预设", prompts: ["p"] }], global: {} }, prompts: [], presetDraft: [], previewTemplate() {} });
eq(nodes(tree).some(node => node.type === "ActionButton" && node.props.children.includes("创建基础预设")), false, "已有预设时仅保留菜单入口");
console.log(`头尾与模板界面测试：${count} 通过`);

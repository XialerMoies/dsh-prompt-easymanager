import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { projectSelection } from "./lib/prompt-selection.mjs";

// State persists across event -> render, so these tests exercise actual confirmation transitions.
let slots = [], cursor = 0;
const react = {
  createElement(type, props, ...children) { return { type, props: props || {}, children: children.flat(Infinity) }; },
  useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], (value) => { slots[i] = typeof value === "function" ? value(slots[i]) : value; }]; },
};
const api = {
  ui: Object.fromEntries(["ActionButton", "Button", "Input", "Menu", "Modal", "Checkbox", "Tag", "PresetSelector", "IconChevronDownOutlineRegular", "IconEditOutlineRegular", "IconEllipsisOutlineRegular"].map((key) => [key, key])),
  route: { ROUTE_PRESETS: "/presets" }, style: new Proxy({}, { get: () => ({}) }),
  label: (name) => name === "harness:identity" ? "身份" : name, tokens: String, mode: { append: "追加" },
  preset: { isNativePreset: (p) => !p, mergeEquivalentPresets: (rows) => rows, presetLabelOf: (p) => p.name, presetDisplayLabel: (rows, index) => rows[index].name },
};
function load(file) {
  let factory;
  runInNewContext(readFileSync(new URL("../" + file, import.meta.url), "utf8"), { window: { __ModuleLoader__: { load: (r) => { factory = r.factory; } } } });
  return factory(() => react).create(api);
}
const combo = load("client.editor.combo.js").ComboBlock;
const library = load("client.editor.library.js").LibraryBlock;
const render = (component, props) => { cursor = 0; return component(props); };
const all = (tree) => tree && typeof tree === "object" ? [tree, ...tree.children.flatMap(all)] : [];
const text = (tree) => typeof tree === "string" ? tree : tree?.children?.map(text).join("") || "";
const button = (tree, label) => all(tree).find((n) => n.type === "ActionButton" && text(n) === label);
const menu = (tree) => all(tree).find((n) => n.type === "Menu" && n.props.items.some((item) => item.id === "__delete"));
let count = 0;
const check = (actual, expected, why) => { assert.deepEqual(actual, expected, why); count++; };
let writes = [];
const props = {
  layout: "manager", editingPresetId: "p", presetsData: { presets: [{ id: "p", name: "共享预设", prompts: ["sample"] }], global: { enabled: true, presetId: "p" }, assignments: { a: "p", b: "p", c: "other" } },
  prompts: [], doPreset: async (payload) => { writes.push(payload); return { ok: true }; },
};
let tree = render(combo, props);
menu(tree).props.onSelect("__delete");
check(writes.length, 0, "菜单删除不立即写入");
tree = render(combo, props);
check(all(tree).some((n) => n.type === "Modal"), true, "使用宿主确认框");
check(text(tree).includes("共享预设") && text(tree).includes("2 个") && text(tree).includes("全局及跟随全局"), true, "确认列出名称与影响范围");
check(text(tree).includes("正文均保留"), true, "确认说明正文不删除");
button(tree, "取消").props.onClick();
check(all(render(combo, props)).some((n) => n.type === "Modal"), false, "取消关闭确认");
check(writes.length, 0, "取消无写入");
menu(render(combo, props)).props.onSelect("__delete");
tree = render(combo, props);
check(button(render(combo, { ...props, presetsBusy: true }), "删除").props.disabled, true, "请求期间禁止重复删除");
await button(tree, "删除").props.onClick();
await Promise.resolve();
check(writes[0].id, "p", "确认后删除目标预设");
check(all(render(combo, props)).some((n) => n.type === "Modal"), false, "成功后关闭确认");
menu(render(combo, props)).props.onSelect("__delete");
tree = render(combo, { ...props, doPreset: async () => null });
await button(tree, "删除").props.onClick();
await Promise.resolve();
check(all(render(combo, props)).some((n) => n.type === "Modal"), true, "失败保留确认供重试");

slots = [];
const original = { id: "sample", name: "共享正文", text: "已修改但尚未保存的内容", description: "说明", category: "other", mode: "append", position: "ordered", order: 950, isNew: false };
let edit = { ...original }, saves = [];
const presets = [{ id: "a", name: "写作", prompts: ["sample"] }, { id: "b", name: "编程", prompts: ["sample"] }];
const snapshot = JSON.stringify(presets);
const libProps = () => ({ edit, presets, prompts: [original, { ...original, id: "SAMPLE-COPY" }], openId: "sample", closedCats: [], builtinCategories: [], customCategories: [], setEdit: (value) => { edit = value; }, send: (payload) => saves.push(payload) });
tree = render(library, libProps());
check(text(tree).includes("引用预设：写作、编程"), true, "展示普通正文的所有引用预设");
button(tree, "另存副本").props.onClick();
check(edit.id, "sample-copy-2", "副本 ID 避免大小写冲突");
check(edit.text, original.text, "另存保留未保存的正文编辑");
check(edit.isNew, true, "另存先进入新草稿");
check(saves.length, 0, "不静默保存副本");
tree = render(library, libProps());
check(text(tree).includes("原提示词及现有预设的勾选保持不变"), true, "副本说明需要另行选择");
button(tree, "保存").props.onClick();
check(saves[0].prompt.id, "sample-copy-2", "保存写入新 ID");
check(saves[0].prompt.text, original.text, "保存副本正文");
check(JSON.stringify(presets), snapshot, "另存不重指现有预设");

slots = [];
let selected;
const selection = { listed: ["harness:identity"], excluded: [], known: [], sections: {} };
tree = render(combo, { ...props, layout: "selection", presetSelection: selection, presetDraft: [], setPresetSelection: (value) => { selected = value; }, sectionsData: { availableNative: ["harness:identity"], globalOverrides: { "harness:identity": { action: "replace", text: "改写" } } } });
const tags = all(tree).filter((n) => n.type === "Checkbox" && n.props["data-section-tag"]);
check(tags.map((n) => n.props.label).join(","), "身份（改写）,身份（原生）", "中文名及正文类型明确区分");
check(text(tree).includes("不会重复注入"), true, "明确同名优先级");
tags[1].props.onChange();
check(Array.from(selected.listed), ["harness:identity"], "取消原生不改变改写选择");
check(Array.from(selected.excluded), ["harness:identity"], "取消原生仅更新排除列表");
tags[0].props.onChange();
check(Array.from(selected.listed), [], "取消改写仅更新改写选择");
check(Array.from(selected.excluded), [], "取消改写不改变原生选择");
// Existing backend semantics: rewrite overrides native even if native is deselected.
for (const excluded of [[], ["harness:identity"]]) {
  const projected = projectSelection({ native: [{ name: "harness:identity", text: "原文" }], selection: { ...selection, excluded, sections: { "harness:identity": { text: "改写" } } } });
  check(JSON.stringify(projected).includes("改写"), true, "选中改写优先且没有改变既有投影语义");
}
slots = [];
const managedBody = { ...original, id: "my-prompt-1", name: "常用正文", position: "head" };
const orphan = { ...original, id: "em-settings-unbound", name: "未关联旧正文" };
let libraryEdit = null, openPrompt = null;
const groupedProps = () => ({ ...libProps(), prompts: [original, managedBody, orphan], edit: libraryEdit, openId: openPrompt,
  presets: [{ id: "owner", name: "停用设置", prompts: [], controls: { enabled: false, bindings: { head: { id: managedBody.id } } } }],
  setEdit: (next) => { libraryEdit = typeof next === "function" ? next(libraryEdit) : next; }, setOpenId: (next) => { openPrompt = typeof next === "function" ? next(openPrompt) : next; } });
tree = render(library, groupedProps());
const managedGroup = (t) => all(t).find((n) => n.type === "Button" && text(n).startsWith("常用设置正文"));
check(managedGroup(tree).props["aria-expanded"], false, "常用设置正文默认折叠");
check(text(tree).includes("常用正文"), false, "配套正文不再混入普通分类");
check(text(tree).includes("未关联旧正文"), true, "不凭 em-settings 文件名隐藏旧正文");
check(all(tree).find((n) => n.props.key === "c" && text(n) === "2 条") !== undefined, true, "个人计数排除配套正文");
managedGroup(tree).props.onClick();
tree = render(library, groupedProps());
check(text(tree).includes("常用正文"), true, "可以展开停用常用设置的正文");
check(all(tree).filter((n) => n.type === "Button" && text(n).startsWith("常用正文")).length, 1, "配套正文只渲染一次");
all(tree).find((n) => n.type === "Button" && text(n).startsWith("常用正文")).props.onClick();
tree = render(library, groupedProps());
button(tree, "编辑").props.onClick();
managedGroup(tree).props.onClick();
tree = render(library, groupedProps());
check(managedGroup(tree).props["aria-expanded"], true, "编辑中的配套正文保持可见");
check(text(tree).includes("引用预设：停用设置"), true, "配套正文保留独立编辑及引用说明");
button(tree, "取消").props.onClick();
tree = render(library, groupedProps());
button(tree, "新建").props.onClick();
check(libraryEdit.id, "my-prompt-2", "新建 ID 仍避开折叠组内的正文");

slots = [];
const sections = load("client.editor.sections.js").SectionsBlock;
const nativeRow = (name, original) => ({ name, original, status: "untouched" });
let drafts = {};
const sectionProps = () => ({ sections: { outcome: "ok", counts: {}, summary: "5 段", applied: [], stale: [],
  pending: [{ name: "deployment:persona-prefix", original: "原文", text: "已存改写", status: "pending", action: "replace" }],
  untouched: [nativeRow("harness:identity", "我是助手"), nativeRow("tool:read", "读取文件"), nativeRow("plan:policy", "规划"), nativeRow("ui:files", "文件引用")],
  emptySlots: [{ key: "missing", name: "tool:absent", reason: "未加载", order: 100 }] }, sectionDrafts: drafts,
  helpIcon: () => null, setOpenSection() {}, setSectionDrafts(value) { drafts = typeof value === "function" ? value(drafts) : value; } });
tree = render(sections, sectionProps());
check(all(tree).filter((n) => n.type === "h4").map(text).join(","), "已改写,身份与人设,工作策略,工具说明,界面与引用", "系统段落按用途分组，改写置前");
const searchBox = (t) => all(t).find((n) => n.props["aria-label"] === "搜索系统段落");
searchBox(tree).props.onChange({ target: { value: "读取文件" } });
tree = render(sections, sectionProps());
check(text(tree).includes("tool:read"), true, "可以按原文搜索");
check(text(tree).includes("harness:identity"), false, "无关段落被过滤");
searchBox(tree).props.onChange({ target: { value: "身份" } });
check(text(render(sections, sectionProps())).includes("harness:identity"), true, "可以按中文名搜索");
searchBox(render(sections, sectionProps())).props.onChange({ target: { value: "DEPLOYMENT:PERSONA" } });
check(text(render(sections, sectionProps())).includes("deployment:persona-prefix"), true, "技术标识搜索忽略大小写");
searchBox(render(sections, sectionProps())).props.onChange({ target: { value: "已存改写" } });
check(text(render(sections, sectionProps())).includes("deployment:persona-prefix"), true, "可以搜索保存的改写正文");
searchBox(render(sections, sectionProps())).props.onChange({ target: { value: "absent" } });
tree = render(sections, sectionProps());
check(text(tree).includes("tool:absent") && !text(tree).includes("没有匹配"), true, "搜索包括未加载的槽位");
searchBox(tree).props.onChange({ target: { value: "不存在的内容" } });
check(text(render(sections, sectionProps())).includes("没有匹配"), true, "无结果时有明确提示");
drafts = { "harness:identity": "草稿" };
tree = render(sections, { ...sectionProps(), openSection: "harness:identity" });
check(text(tree).includes("harness:identity") && text(tree).includes("保存改写"), true, "过滤不隐藏正在编辑的段落");
button(tree, "清除").props.onClick();
tree = render(sections, sectionProps());
check(searchBox(tree).props.value, "", "清除恢复全部段落");
check(drafts["harness:identity"], "草稿", "搜索和分组不修改草稿");
console.log(`初次使用交互测试：${count} 通过`);

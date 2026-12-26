import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { planPresetImport } from "./lib/preset-import.mjs";
const selection = { listed: ["harness:identity"], excluded: ["tool:read"], known: [], sections: {} };
const prompt = { id: "sample", name: "示例", text: "<script>not executed</script>", mode: "append", order: 950, description: "", category: "domain" };
const input = { format: "dsh-prompt-preset", version: 1, preset: { name: "文件预设", note: "说明", selection, prompts: [prompt], sectionOverrides: { "harness:identity": { action: "replace", text: "文件改写" } } } };
const local = { ...prompt, text: "本地正文" };
const state = { presets: { existing: { name: "正在使用的预设", prompts: ["sample"], selection } }, sectionOverrides: { "harness:identity": { action: "replace", text: "本地改写" } }, assignments: { sessionA: "existing" }, global: {} };
const library = { raw: () => [local], portable: () => local };
const plan = (choices) => planPresetImport(input, state, library, { choices }).preview;

// Hook state is kept per component instance, including nested disclosure rows.
const states = new Map();
let current;
const renderComponent = (component, props, key) => {
  const parent = current;
  if (!states.has(key)) states.set(key, []);
  current = { key, slots: states.get(key), cursor: 0, children: 0 };
  try { return component(props); } finally { current = parent; }
};
const react = {
  createElement(type, props, ...children) {
    if (typeof type === "function") return renderComponent(type, { ...props, children: children.flat(Infinity) }, current.key + "/" + (props?.key ?? current.children++));
    return { type, props: props || {}, children: children.flat(Infinity) };
  },
  useState(initial) {
    const slots = current.slots, index = current.cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (value) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
  },
};
let factory;
runInNewContext(readFileSync(new URL("../client.editor.transfer.js", import.meta.url), "utf8"), { window: { __ModuleLoader__: { load: (r) => { factory = r.factory; } } } });
const box = factory(() => react).create({ ui: {
  Modal: "dsh-modal", Input: "dsh-input", Menu: "dsh-menu", ActionButton: "dsh-button", Checkbox: "dsh-checkbox",
  DisclosureRow: (props) => react.createElement("dsh-disclosure", { ...props, onToggle: props.expandable && props.expandOnRowClick ? props.onToggle : () => {} }, props.open ? props.children : []),
}, style: { PRE: {}, STATUS_LINE: {}, CARD_DETAILS: {} } });
const nodes = (tree, type) => [tree, ...(tree?.children || []).flatMap((child) => child && typeof child === "object" ? nodes(child, type) : [])].filter((node) => node?.type === type);
const text = (tree) => typeof tree === "string" ? tree : (tree?.children || []).map(text).join(" ");
let checks = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
let preview = { data: plan(), markdown: "fixture", draftName: "文件预设", choices: { prompts: {}, sections: {} }, dirty: false };
let submitted = 0, cancelled = 0, changed;
const props = () => ({ preview, busy: false, setPreview: (value) => { preview = value; },
  previewImport: (...args) => { changed = args; }, commitImport: () => { submitted++; }, cancelImport: () => { cancelled++; } });
const render = (over = {}) => renderComponent(box.ImportPanel, { ...props(), ...over }, "preview-" + preview.data.planToken);
const button = (tree, label) => nodes(tree, "dsh-button").find((node) => text(node) === label);

let tree = render();
check(tree.type, "dsh-modal", "预览放在宿主浮窗，不撑开工具栏");
check(tree.props.open, true, "导入预览打开浮窗");
render({ busy: true }).props.onClose(); check(cancelled, 0, "写入中不关闭预览");
check(nodes(tree, "details")[0].props.open, undefined, "兼容性与非冲突正文默认折叠");
check(nodes(tree, "dsh-menu").length, 2, "两种冲突分别选择");
check(text(tree).includes("导入后不自动启用"), true, "明确不自动启用");
const counted = render({ preview: { ...preview, data: { ...preview.data, prompts: 2, personalPrompts: 1, managedBodies: 1, hasControls: true } } });
check(text(counted).includes("1 条个人提示词"), true, "概览按个人正文计数而非总正文计数");
check(text(counted).includes("常用设置（1 段配套正文）"), true, "常用设置正文单独说明");
const templateData = { ...preview.data, planToken: "template", personalPrompts: 0, rewrites: 0, hasControls: true, managedBodies: 1,
  promptRows: preview.data.promptRows.map(row => ({ ...row, conflict: false })), sectionRows: [] };
const templateTree = render({ preview: { ...preview, source: "template", data: templateData } });
check(templateTree.props.title, "模板预览", "模板标题由宿主浮窗提供");
check(text(templateTree).includes("将创建「"), false, "不重复名称和长句摘要");
check(text(templateTree).includes("0 条个人提示词"), false, "隐藏空内容计数");
check(text(templateTree).includes("内容冲突：0 项"), false, "无冲突时不显示空提醒");
check(nodes(templateTree, "dsh-menu").length, 0, "模板无冲突时仅查看正文，无需选择处理方式");
check(nodes(templateTree, "dsh-disclosure")[0].props.title, prompt.name, "模板正文用名称展示，省略内部ID与处理状态");
check(text(templateTree).includes("兼容信息"), true, "兼容信息仍可按需展开");
const disclosures = nodes(tree, "dsh-disclosure");
disclosures[0].props.onToggle();
disclosures[1].props.onToggle();
tree = render();
check(text(tree).includes(prompt.text), true, "展开可看文件正文");
check(text(tree).includes("本地正文"), true, "可对照本地正文");
check(text(tree).includes("正在使用的预设（正在使用）"), true, "覆盖影响预设可见");
check(nodes(tree, "script").length, 0, "导入内容不解释为 HTML");
const menu = nodes(tree, "dsh-menu")[0];
check(Boolean(menu.props.anchor), true, "使用原生 Menu 的 anchor 契约");
check(Array.from(menu.props.items, (item) => item.id), ["rename", "reuse", "skip", "overwrite"], "个人冲突选项完整");
menu.props.onSelect("overwrite");
check(changed[2].prompts.sample, "overwrite", "选择覆盖后重新请求预览");
nodes(tree, "dsh-input")[0].props.onChange({ target: { value: "改名" } });
tree = render();
check(button(tree, "导入").props.disabled, true, "修改名称后必须更新预览");
check(Boolean(button(tree, "更新预览")), true, "提供更新预览动作");
button(tree, "更新预览").props.onClick();
check(changed[1], "改名", "传递新名称");

preview = { ...preview, data: plan({ prompts: { sample: "overwrite" }, sections: { "harness:identity": "overwrite" } }), choices: { prompts: { sample: "overwrite" }, sections: { "harness:identity": "overwrite" } }, dirty: false };
tree = render();
check(button(tree, "导入").props.disabled, true, "覆盖前需要核对共享影响");
check(nodes(tree, "p").some((node) => node.props.role === "alert"), true, "覆盖共享正文的提醒始终显示在折叠区外");
nodes(tree, "dsh-checkbox")[0].props.onChange(true);
tree = render();
check(button(tree, "导入").props.disabled, false, "核对后允许覆盖导入");
button(tree, "导入").props.onClick();
check(submitted, 1, "导入动作已连接");
const busyTree = render({ busy: true });
check(button(busyTree, "处理中…").props.disabled, true, "请求期间禁用重复提交");
check(button(busyTree, "取消").props.disabled, true, "写入期间不伪装可取消");
button(tree, "取消").props.onClick();
check(cancelled, 1, "取消动作已连接");

let cleared = 0;
const result = { name: "另存预设", warning: "运行状态需重新读取", result: { preset: { renamed: true, originalName: "原预设" }, prompts: [{ id: "sample", targetId: "sample-imported", name: "示例", action: "rename" }], sections: [{ name: "harness:identity", action: "skip" }] } };
tree = renderComponent(box.TransferStatus, { error: null, result, clearStatus: () => { cleared++; } }, "result");
check(nodes(tree, "details")[0].props.open, undefined, "成功结果逐项明细默认折叠");
check(text(tree).includes("sample → sample-imported"), true, "结果说明重命名");
check(text(tree).includes("跳过"), true, "结果说明跳过条目");
check(text(tree).includes("运行状态需重新读取"), true, "保存成功与刷新失败区分");
button(tree, "关闭提示").props.onClick();
check(cleared, 1, "结果可以关闭");
tree = renderComponent(box.TransferStatus, { error: "恢复未完成；恢复资料：fixture", result: null, clearStatus: () => {} }, "error");
check(text(tree).includes("恢复未完成"), true, "不完整恢复错误保留可见");
check(nodes(tree, "div").some((node) => node.props.role === "alert"), true, "错误用独立提示区展示");
console.log(`预设导入界面测试：${checks} 通过`);

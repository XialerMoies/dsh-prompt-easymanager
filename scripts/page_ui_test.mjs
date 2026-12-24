import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
let count = 0;
const eq = (a, b, why) => { assert.deepEqual(JSON.parse(JSON.stringify(a)), b, why); count++; };
let cells = [], cursor = 0, factory;
const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
  useState(initial) { const i = cursor++; if (!(i in cells)) cells[i] = initial; return [cells[i], next => { cells[i] = typeof next === "function" ? next(cells[i]) : next; }]; },
  useRef(initial) { const i = cursor++; if (!(i in cells)) cells[i] = { current: initial }; return cells[i]; },
  useEffect() {},
};
runInNewContext(readFileSync(new URL("../client.page.js", import.meta.url), "utf8"), {
  window: { __ModuleLoader__: { load(reg) { factory = reg.factory; } } },
});
const Button = () => {}, Combo = () => {}, Modal = () => {}, Controls = () => {}, Review = () => {}, Input = () => {};
const api = { ui: { ActionButton: Button, Modal, Input }, style: { STATUS_LINE: {} } };
const box = factory(() => React).create(api);
const selected = [], posts = [], assignments = [];
const base = { name: "A", prompts: ["a"], selection: { listed: [], excluded: [], sections: {}, known: [] } };
let saveResult = null, assignError = null, sessionError = null, deferSave;
const m = { editingPresetId: "a", presetBaselineRef: { current: structuredClone(base) }, presetDraft: ["a"], presetSelection: structuredClone(base.selection),
  renameDraft: "", presetName: "", presetsData: { global: { enabled: true, presetId: "b" }, assignments: { s1: "a" }, presets: [{ ...base, id: "a" }, { ...base, id: "b", name: "B" }] },
  sectionDrafts: {}, selectPreset: id => selected.push(id), doPreset: async body => { posts.push(body); return deferSave ? new Promise(resolve => { deferSave = resolve; }) : saveResult; },
  setRenameDraft: name => { m.renameDraft = name; }, setRenaming: value => { m.renaming = value; }, setPresetName: value => { m.presetName = value; },
  loadApplySessions: async () => { if (sessionError) throw new Error(sessionError); return { sessions: [{ id: "s1", name: "产品讨论" }] }; },
  applySavedPreset: async (...args) => { assignments.push(args); if (assignError) throw new Error(assignError); return { ok: true }; },
};
function render() { cursor = 0; return box.ManagementPage({ model: m, ComboBlock: Combo, ReviewBlock: Review, comboProps: {}, ControlsBlock: Controls, library: { type: "library-marker", props: {}, children: [] }, sections: { type: "system-marker", props: {}, children: [] }, capabilities: { type: "runtime-marker", props: {}, children: [] } }); }
const nodes = el => !el || typeof el !== "object" ? [] : [el, ...(el.children || []).flatMap(nodes)];
const find = (tree, predicate) => nodes(tree).find(predicate);
const button = (tree, text) => find(tree, el => el.type === Button && el.children.includes(text));
const manager = tree => find(tree, el => el.type === Combo && el.props.layout === "manager");
const settle = async () => { for (let n = 0; n < 16; n++) await Promise.resolve(); };
const text = tree => nodes(tree).flatMap(el => el.children.filter(c => typeof c === "string")).join(" ");
eq(box.isDirty(m), false);
let tree = render();
const footer = find(tree, el => el.type === 'footer');
eq(!!footer && footer.props.hidden === false, true, '预设操作位于独立底栏');
eq(!!button(footer, '保存') && !!button(footer, '保存并应用…'), true, '底栏提供保存与明确范围应用');
eq(!!button(find(tree, el => el.props.className === 'dpe-page-toolbar'), '保存'), false, '顶部工具栏不重复保存操作');
eq(nodes(tree).filter(el => el.props.role === "tab").map(el => el.children[0]), ["预设", "提示词库", "个人提示词", "系统改写"], "主导航只有两页，运行设置使用齿轮入口");
eq(nodes(tree).filter(el => el.type === Controls).length, 1, "常用设置只挂载一份并位于预设页");
eq(!!find(find(tree, el => el.props.id === "dpe-region-overview"), el => el.type === Controls), true);
const selection = find(tree, el => el.type === "details" && el.children.some(c => c?.type === "summary" && c.children.includes("选择提示词")));
eq(!!selection && !selection.props.open, true, "组合清单默认收起");
eq(find(selection, el => el.type === Combo).props.collapsedNative, true, "原生段落再放入高级编辑");
eq(text(tree).includes("用于 1 个指定会话"), true, "使用范围来自实际分配而非当前编辑选择");
manager(tree).props.onSelectPreset("b"); eq(selected, ["b"]); eq(posts.length, 0);
find(tree, el => el.type === Input).props.onChange({ target: { value: "新名称" } });
tree = render(); eq(box.isDirty(m), true, "直接改名进入同一份预设草稿");
await button(tree, "保存").props.onClick(); eq(posts.at(-1).name, "新名称"); eq(assignments.length, 0, "普通保存不应用");
button(tree, "提示词库").props.onClick(); tree = render();
eq(find(tree, el => el.props.className === "dpe-page-toolbar").props.hidden, true, "提示词库隐藏预设操作栏");
eq(!!find(tree, el => el.type === "library-marker"), true);
eq(!!find(tree, el => el.type === "system-marker"), true);
find(tree, el => el.props["aria-label"] === "运行设置").props.onClick(); tree = render();
eq(find(tree, el => el.props.id === "dpe-region-runtime").props.hidden, false);
eq(find(tree, el => el.props.className === "dpe-page-toolbar").props.hidden, true, "运行设置隐藏预设操作栏");
button(tree, "预设").props.onClick(); tree = render(); eq(m.renameDraft, "新名称", "切页不丢名称草稿");
manager(tree).props.onSelectPreset("b"); tree = render();
eq(!!find(tree, el => el.type === Modal), true);
button(tree, "保存后继续").props.onClick(); await settle();
eq(!!find(render(), el => el.type === Modal), true, "保存失败保留切换确认");
button(render(), "继续编辑").props.onClick();
let transferStarted = 0;
eq(manager(render()).props.onBeforeTransfer(() => transferStarted++), true, "导入前先处理预设草稿");
tree = render(); button(tree, "放弃修改").props.onClick(); eq(transferStarted, 1);
let imported = 0;
m.commitImport = async (preview, acknowledged) => { imported++; return { id: preview.id, acknowledged }; };
const importPreview = { id: 'imported' };
await manager(render()).props.commitImport(importPreview, true);
eq(imported, 0, '导入预览期间新增的预设草稿也受到保护');
button(render(), '继续编辑').props.onClick(); eq(imported, 0, '取消导入切换保留草稿');
await manager(render()).props.commitImport(importPreview, true);
button(render(), '放弃修改').props.onClick(); await settle(); eq(imported, 1, '处理草稿后才提交导入');
m.renaming = false; m.renameDraft = '';
await manager(render()).props.commitImport(importPreview, true); eq(imported, 2, '没有草稿时直接提交导入');
button(render(), "保存并应用…").props.onClick(); await settle(); tree = render();
eq(button(tree, "保存并应用").props.disabled, true, "必须明确选择范围");
button(tree, "全局").props.onClick(); tree = render();
button(tree, "保存并应用").props.onClick(); await settle();
eq(assignments.length, 0, "保存失败时不发送应用请求");
eq(text(render()).includes("尚未应用"), true);
saveResult = { id: "renamed-id" }; assignError = "拒绝写入";
button(render(), "保存并应用").props.onClick(); await settle();
eq(assignments.at(-1), ["renamed-id", "global", ""], "应用保存返回的新 ID");
eq(text(render()).includes("预设已保存，但应用失败"), true);
const savedPosts = posts.length; assignError = null;
button(render(), "重试应用").props.onClick(); await settle();
eq(posts.length, savedPosts, "重试应用不重复保存");
eq(!!find(render(), el => el.type === Modal), false);
button(render(), "保存并应用…").props.onClick(); await settle();
button(render(), "指定会话").props.onClick(); tree = render();
eq(button(tree, "保存并应用").props.disabled, true);
find(tree, el => el.type === "select").props.onChange({ target: { value: "s1" } });
deferSave = true; const beforeDouble = posts.length;
button(render(), "保存并应用").props.onClick(); button(render(), "处理中…").props.onClick();
eq(posts.length, beforeDouble + 1, "双击只保存一次");
deferSave({ id: "saved-session" }); deferSave = null; await settle();
eq(assignments.at(-1), ["saved-session", "session", "s1"]);
eq(find(render(), el => el.type === Review).props.target.sessionId, "s1", "应用后自动核对刚选的会话");
eq(find(render(), el => el.type === "details" && el.props.open === true)?.props.open, true, "应用后展开核对结果");
sessionError = "读取错误";
button(render(), "保存并应用…").props.onClick(); await settle();
eq(text(render()).includes("会话列表读取失败"), true);
button(render(), "全局").props.onClick();
eq(button(render(), "保存并应用").props.disabled, false, "会话读取失败不妨碍明确选择全局");
button(render(), "取消").props.onClick();
m.renaming = false; m.renameDraft = "";
const copiedPrompts = [...m.presetDraft], copiedSelection = structuredClone(m.presetSelection);
manager(render()).props.onCopyPreset();
eq(m.renameDraft, "A（副本）", "复制时明确命名为副本");
eq(m.presetName, "__new_preset__", "副本保存为新预设");
eq(m.presetDraft, copiedPrompts, "复制保留当前提示词组合");
eq(m.presetSelection, copiedSelection, "复制保留当前改写选择");
m.renaming = false; m.renameDraft = ""; m.presetName = ""; m.controlsDraft = null;
m.selectPreset = id => { selected.push(id); if (id === null) { m.editingPresetId = null; m.presetDraft = []; m.presetSelection = { listed: [], excluded: [], sections: {}, known: [] }; } };
manager(render()).props.onNewPreset();
eq(m.presetDraft, [], "新建预设从空白开始，不继承隐藏提示词");
eq(m.presetSelection, { listed: [], excluded: [], sections: {}, known: [] });
eq(m.presetName, "__new_preset__");

// The review panel follows the just-applied session without another selection.
{
  let reviewFactory, reviewCells = [], reviewCursor = 0, effects = [], urls = [], reviewPayload = {};
  const reviewReact = { ...React,
    useState(initial) { const i = reviewCursor++; if (!(i in reviewCells)) reviewCells[i] = initial; return [reviewCells[i], next => { reviewCells[i] = typeof next === "function" ? next(reviewCells[i]) : next; }]; },
    useRef(initial) { const i = reviewCursor++; if (!(i in reviewCells)) reviewCells[i] = { current: initial }; return reviewCells[i]; },
    useEffect(effect, deps) { const i = reviewCursor++; if (!reviewCells[i] || deps.some((v, n) => v !== reviewCells[i][n])) { reviewCells[i] = deps; effects.push(effect); } },
  };
  const Selector = () => {};
  runInNewContext(readFileSync(new URL("../client.page.review.js", import.meta.url), "utf8"), {
    window: { __ModuleLoader__: { load(reg) { reviewFactory = reg.factory; } } },
    fetch: async url => { urls.push(url); return { ok: true, json: async () => ({ ok: true, sessions: [{ id: "s1", name: "产品讨论" }], sessionId: "s1", status: "applied", presetName: "A", source: "session", checkedAt: new Date().toISOString(), rows: [], ...reviewPayload }) }; },
  });
  const ReviewBlock = reviewFactory(() => reviewReact).create({ label: name => name === "identity" ? "身份" : name, route: { ROUTE_STATE: "/state" }, ui: { ActionButton: Button, PresetSelector: Selector }, style: { STATUS_LINE: {} } }).ReviewBlock;
  const target = { sessionId: "s1" };
  let reviewProps = { target };
  const reviewRender = () => { reviewCursor = 0; return ReviewBlock(reviewProps); };
  reviewRender(); effects.splice(0).forEach(run => run()); await settle();
  eq(urls, ["/state?review=1&session=s1"], "应用后直接核对所选会话，不再先读空白状态");
  const reviewed = reviewRender();
  eq(find(reviewed, el => el.type === Selector).props.label, "产品讨论");
  eq(!!button(reviewed, "将编辑中的预设用于此会话"), false, "核对区不重复提供应用按钮");
  reviewPayload = { rows: [{ id: "identity", name: "identity", kind: "rewrite", status: "missing", reason: "正文不存在", action: "恢复正文" }],
    guidance: [{ reason: "当前预设尚未应用", action: "保存并应用" }], inactive: [{ id: "idle", name: "工作约定", kind: "prompt", status: "unselected", reason: "常用设置关闭", action: "选用并保存" }] };
  reviewProps = { target, editedPreset: { id: "not applied" }, dirty: true };
  reviewRender(); effects.splice(0).forEach(run => run()); await settle();
  const explained = reviewRender();
  eq(urls.at(-1), "/state?review=1&session=s1&preset=not%20applied", "核对携带正在编辑的预设供比较，不更改会话分配");
  eq(text(explained).includes("身份（改写） · 正文缺失"), true, "核对行使用中文名并区分改写");
  eq(text(explained).includes("正文不存在 恢复正文"), true, "失败行显示原因与可执行操作");
  eq(text(explained).includes("当前预设尚未应用 保存并应用"), true);
  eq(text(explained).includes("预设有未保存修改"), true);
  eq(!!find(explained, el => el.type === "details" && text(el).startsWith("未选用的内容（1）") && !el.props.open), true, "未选用内容默认折叠");
  reviewPayload = { rows: [], inactive: [], guidance: [] };
  button(explained, "重新核对").props.onClick(); await settle();
  eq(text(reviewRender()).includes("正文不存在"), false, "重新核对清除旧原因");
}
console.log(`简化管理页面：${count} assertions passed`);

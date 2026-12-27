import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
let count = 0;
const eq = (a, b, why) => { assert.deepEqual(JSON.parse(JSON.stringify(a)), b, why); count++; };
let cells = [], cursor = 0, factory, previewRequests = [];
const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
  useState(initial) { const i = cursor++; if (!(i in cells)) cells[i] = initial; return [cells[i], next => { cells[i] = typeof next === "function" ? next(cells[i]) : next; }]; },
  useRef(initial) { const i = cursor++; if (!(i in cells)) cells[i] = { current: initial }; return cells[i]; },
  useEffect() {},
};
runInNewContext(readFileSync(new URL("../client.page.js", import.meta.url), "utf8"), {
  window: { __ModuleLoader__: { load(reg) { factory = reg.factory; } } },
  fetch: async (url, init) => {
    previewRequests.push({ url, init: JSON.parse(JSON.stringify(init)) });
    return { ok: true, json: async () => ({ preview: { title: "配置预演，非下一次线上请求", preset: { name: "A" }, rows: [{ label: "missing-section", status: "stale", text: "stored" }, { label: "chosen-section", status: "selected", text: "chosen" }], exclusions: [], conflicts: [], tokenEstimate: 0 } }) };
  },
});
const Button = () => {}, Combo = () => {}, Modal = () => {}, Controls = () => {}, Review = () => {}, Input = () => {};
const api = { ui: { ActionButton: Button, Modal, Input }, style: { STATUS_LINE: {} } };
const box = factory(() => React).create(api);
const selected = [], posts = [], assignments = [];
const base = { name: "A", prompts: ["a"], selection: { listed: [], excluded: [], sections: {}, known: [] } };
let saveResult = null, assignError = null, sessionError = null, deferSave;
const m = { editingPresetId: "a", presetBaselineRef: { current: structuredClone(base) }, presetDraft: ["a"], presetSelection: structuredClone(base.selection),
  renameDraft: "", presetName: "", presetsData: { global: { enabled: true, presetId: "b" }, assignments: { s1: "a" }, presets: [{ ...base, id: "a" }, { ...base, id: "b", name: "B" }, { ...base, id: "c", name: "系统提示词（原生）" }] },
  sectionDrafts: {}, selectPreset: id => selected.push(id), doPreset: async body => { posts.push(body); return deferSave ? new Promise(resolve => { deferSave = resolve; }) : saveResult; },
  setRenameDraft: name => { m.renameDraft = name; }, setRenaming: value => { m.renaming = value; }, setPresetName: value => { m.presetName = value; },
  loadApplySessions: async () => { if (sessionError) throw new Error(sessionError); return { sessions: [{ id: "s1", name: "产品讨论" }] }; },
  applySavedPreset: async (...args) => { assignments.push(args); if (assignError) throw new Error(assignError); return { ok: true }; },
};
function render() { cursor = 0; return box.ManagementPage({ model: m, ComboBlock: Combo, ReviewBlock: Review, comboProps: {}, ControlsBlock: Controls, library: { type: "library-marker", props: {}, children: [] }, sections: { type: "system-marker", props: {}, children: [] }, capabilities: { type: "runtime-marker", props: {}, children: [] } }); }
const nodes = el => !el || typeof el !== "object" ? [] : [el, ...(el.children || []).flatMap(nodes)];
const find = (tree, predicate) => nodes(tree).find(predicate);
const button = (tree, text) => {
  const modals = nodes(tree).filter(el => el.type === Modal);
  for (const modal of modals) { const found = find(modal, el => el.type === Button && el.children.includes(text)); if (found) return found; }
  return find(tree, el => el.type === Button && el.children.includes(text));
};
const manager = tree => find(tree, el => el.type === Combo && el.props.layout === "manager-actions");
const settle = async () => { for (let n = 0; n < 16; n++) await Promise.resolve(); };
const text = tree => nodes(tree).flatMap(el => el.children.filter(c => typeof c === "string")).join(" ");
eq(box.isDirty(m), false);
let tree = render();
button(tree, "查看内容").props.onClick(); await settle(); tree = render();
eq(previewRequests.length, 1, "没有 previewConfig 时预演仍调用兼容接口");
eq(JSON.parse(previewRequests[0].init.body), { action: "config-preview", id: "a" });
eq(!!find(tree, el => el.type === Modal && el.props.title === "预设内容"), true, "兼容旧接口标题，查看内容窗口使用明确的新名称");
eq(text(tree).includes("本次未加载") && text(tree).includes("已选用"), true, "内容状态使用用户能懂的名称");
eq(text(tree).includes("stale") || text(tree).includes("selected"), false, "不露出内部状态码");
button(tree, "关闭").props.onClick(); tree = render();
m.previewConfig = () => { throw new Error("测试同步错误"); };
button(tree, "查看内容").props.onClick(); await settle(); tree = render();
eq(!!find(tree, el => el.type === Modal && text(el).includes("测试同步错误")), true, "预演模型同步抛错也显示错误");
m.previewConfig = undefined;
button(tree, "关闭").props.onClick(); tree = render();
const summary = find(tree, el => typeof el.props.className === 'string' && el.props.className.split(/\s+/).includes('dpe-preset-summary'));
eq(!!find(summary, el => el.props['aria-label'] === '预设列表'), true, '主页面直接展示预设列表');
eq(nodes(summary).filter(el => el.props.className === 'dpe-preset-list-row').length, 4, '列表同时展示原生项和所有已保存预设');
const nativeRowInitial = find(summary, el => el.type === "div" && el.props.className === "dpe-preset-list-row" && text(el).includes("DSH默认提示词"));
eq(text(nativeRowInitial).includes("DSH默认提示词"), true, "原生项标签明确区别于同名的已保存预设");
eq(text(find(summary, el => el.type === "div" && el.props.className === "dpe-preset-list-row" && text(el).includes("未应用") && text(el).includes("系统提示词（原生）"))).includes("系统提示词（原生）"), true, "保留同名已保存预设的用户命名");
eq(!!button(summary, '编辑'), true, '每套预设都有直接编辑入口');
eq(!!button(summary, '应用'), true, '未修改的当前预设直接显示应用');
eq(!!button(summary, '保存并应用'), false, '未修改时不显示保存并应用');
eq(!!find(find(tree, el => el.props.id === 'dpe-region-overview'), el => el.type === Controls), false, '主页面不重复挂载编辑器');
eq(nodes(tree).filter(el => el.props.role === "tab").map(el => el.children[0]), ["预设", "提示词库", "运行设置", "个人提示词", "系统改写"], "诊断不占用主导航页签");
eq(nodes(tree).filter(el => el.type === Review).length, 0, "未打开核对弹窗时不读取会话装配");
eq(text(find(summary, el => el.props.className === "dpe-preset-application")).includes("全局使用：B"), true, "核对入口位于实际全局应用状态旁");
button(tree, "检查生效").props.onClick(); tree = render();
eq(find(tree, el => el.type === Modal && el.props.title === "检查生效").props.open, true, "按需打开原生核对弹窗");
eq(nodes(tree).filter(el => el.type === Review).length, 1, "只保留一份独立核对组件");
button(tree, "关闭").props.onClick(); tree = render();
eq(nodes(tree).filter(el => el.type === Review).length, 0, "关闭弹窗卸载核对组件并停止后台核对");
button(tree, "预设").props.onClick(); tree = render();
eq(nodes(tree).filter(el => el.type === Controls).length, 0, "主页面不挂载常用设置编辑器");
eq(text(tree).includes("用于 1 个指定会话"), true, "使用范围来自实际分配而非当前编辑选择");
const rowA = find(tree, el => el.type === "div" && el.props.className === "dpe-preset-list-row" && text(el).includes("A"));
manager(tree).props.onSelectPreset("b"); eq(selected, ["b"]); eq(posts.length, 0);
saveResult = { id: "edited-id" };
button(find(tree, el => typeof el.props.className === "string" && el.props.className.split(/\s+/).includes("dpe-preset-summary")), "编辑").props.onClick();
tree = render();
find(tree, el => el.type === Input && el.props["aria-label"] === "预设名称").props.onChange({ target: { value: "新名称" } });
tree = render(); eq(box.isDirty(m), true, "浮窗内改名进入同一份预设草稿");
await button(tree, "保存").props.onClick(); await settle(); eq(posts.at(-1).name, "新名称"); eq(assignments.length, 0, "普通保存不应用");
button(tree, "提示词库").props.onClick(); tree = render();
eq(find(tree, el => el.props.id === "dpe-region-overview").props.hidden, true, "提示词库隐藏预设列表");
eq(!!find(tree, el => el.type === "library-marker"), true);
eq(!!find(tree, el => el.type === "system-marker"), true);
button(tree, "运行设置").props.onClick(); tree = render();
eq(find(tree, el => el.props.id === "dpe-region-runtime").props.hidden, false);
eq(find(tree, el => el.props.id === "dpe-region-overview").props.hidden, true, "运行设置隐藏预设列表");
button(tree, "预设").props.onClick(); tree = render(); eq(m.renameDraft, "新名称", "切页不丢名称草稿");
 m.renaming = true; tree = render();
manager(tree).props.onSelectPreset("b"); tree = render();
eq(!!find(tree, el => el.type === Modal), true);
saveResult = null;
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
m.renaming = true; m.renameDraft = "待应用修改";
button(render(), "保存并应用").props.onClick(); await settle(); tree = render();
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
button(render(), "保存并应用").props.onClick(); await settle();
button(render(), "指定会话").props.onClick(); tree = render();
eq(button(tree, "保存并应用").props.disabled, true);
find(tree, el => el.type === "select").props.onChange({ target: { value: "s1" } });
await settle();
eq(text(render()).includes("传递方式尚未确认"), true, "未知连接不能默认为可靠中途更新");
const originalApplyLoader = m.loadApplySessions;
for (const [mode, expected] of [["reminder", "已有规则可能继续沿用"], ["in-history", "历史中的系统消息"], ["not-declared", "连接未声明"]]) {
  m.loadApplySessions = async id => ({ sessionId: id, evidence: { update: { mode } } });
  find(render(), el => el.type === "select").props.onChange({ target: { value: "s1" } }); await settle();
  eq(text(render()).includes(expected), true, "应用前显示所选会话更新边界：" + mode);
}
const pendingUpdates = [];
m.loadApplySessions = id => new Promise(resolve => pendingUpdates.push({ id, resolve }));
find(render(), el => el.type === "select").props.onChange({ target: { value: "s1" } }); await settle();
find(render(), el => el.type === "select").props.onChange({ target: { value: "s1" } }); await settle();
pendingUpdates[1].resolve({ sessionId: "s1", evidence: { update: { mode: "in-history" } } }); await settle();
pendingUpdates[0].resolve({ sessionId: "s1", evidence: { update: { mode: "reminder" } } }); await settle();
eq(text(render()).includes("历史中的系统消息"), true, "过期元数据响应不覆盖较新的核对");
m.loadApplySessions = originalApplyLoader;
deferSave = true; const beforeDouble = posts.length;
button(render(), "保存并应用").props.onClick(); button(render(), "处理中…").props.onClick();
eq(posts.length, beforeDouble + 1, "双击只保存一次");
deferSave({ id: "saved-session" }); deferSave = null; await settle();
eq(assignments.at(-1), ["saved-session", "session", "s1"]);
eq(!!find(render(), el => el.type === Review), false, "应用成功不自动打开诊断");
eq(find(render(), el => el.props.id === "dpe-region-overview").props.hidden, false, "应用后留在预设页");
eq(!!find(render(), el => el.type === Modal && el.props.title === "编辑预设"), false, "应用成功后关闭编辑器");
button(render(), "检查生效").props.onClick();
eq(find(render(), el => el.type === Review).props.target.sessionId, "s1", "手动检查时优先核对刚应用的会话");
button(render(), "关闭").props.onClick();
button(render(), "预设").props.onClick();
button(find(render(), el => el.props.className === "dpe-page-stack dpe-preset-summary"), "编辑").props.onClick();
sessionError = "读取错误";
button(render(), "保存并应用").props.onClick(); await settle();
eq(text(render()).includes("会话列表读取失败"), true);
button(render(), "全局").props.onClick();
eq(button(render(), "保存并应用").props.disabled, false, "会话读取失败不妨碍明确选择全局");
button(render(), "取消").props.onClick();
m.renaming = false; m.renameDraft = "";
tree = render();
const rowB = find(tree, el => el.type === "div" && el.props.className === "dpe-preset-list-row" && text(el).includes("B"));
button(rowB, "应用").props.onClick(); await settle(); tree = render();
eq(find(tree, el => el.type === Modal && el.props.title === "应用预设").props.open, true, "未选中的预设可从自己的行直接应用");
button(tree, "全局").props.onClick(); tree = render();
button(tree, "应用").props.onClick(); await settle();
eq(assignments.at(-1), ["b", "global", ""], "直接应用行把对应预设 ID 传给应用请求");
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
tree = render();
eq(!!find(tree, el => el.type === Modal), true, "新建预设打开完整编辑浮窗");
eq(!!find(tree, el => el.type === Controls), true, "新建浮窗包含常用设置编辑器");
const newPresetInput = find(tree, el => el.type === Input && el.props["aria-label"] === "预设名称");
newPresetInput.props.onChange({ target: { value: "新预设" } });
tree = render();
button(tree, "保存").props.onClick(); await settle();
eq(m.presetDraft, [], "新建预设从空白开始，不继承隐藏提示词");
eq(m.presetSelection, { listed: [], excluded: [], sections: {}, known: [] });
eq(m.presetName, "__new_preset__");
eq(m.renameDraft, "新预设", "浮窗编辑页名称带入新预设草稿");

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
  eq(text(explained).includes("预设或提示词有未保存修改"), true);
  eq(!!find(explained, el => el.type === "details" && text(el).startsWith("未选用的内容（1）") && !el.props.open), true, "未选用内容默认折叠");
  reviewPayload = { rows: [], inactive: [], guidance: [] };
  button(explained, "重新核对").props.onClick(); await settle();
  eq(text(reviewRender()).includes("正文不存在"), false, "重新核对清除旧原因");
  const beforeHide = urls.length;
  reviewProps = { target, active: false };
  reviewRender(); effects.splice(0).forEach(run => run()); await settle();
  eq(urls.length, beforeHide, "隐藏检查页不触发会话装配");
  reviewProps = { target, active: true };
  reviewRender(); effects.splice(0).forEach(run => run()); await settle();
  eq(urls.at(-1), "/state?review=1&session=s1", "重新进入自动核对保留的会话");
  find(reviewRender(), el => el.type === Selector).props.onSelect('s2'); await settle();
  reviewProps = { target, active: false };
  reviewRender(); effects.splice(0).forEach(run => run()); await settle();
  reviewProps = { target, active: true };
  reviewRender(); effects.splice(0).forEach(run => run()); await settle();
  eq(urls.at(-1), "/state?review=1&session=s2", "手动切换会话后不会被旧应用目标重置");
}
{
  m.selectPreset = id => {
    const preset = (m.presetsData.presets || []).find(item => item.id === id);
    m.editingPresetId = preset ? preset.id : null;
    m.presetBaselineRef.current = structuredClone(preset || { prompts: [], selection: {} });
    m.presetDraft = preset ? [...preset.prompts] : [];
    m.presetSelection = structuredClone(preset ? preset.selection : { listed: [], excluded: [], sections: {}, known: [] });
    m.presetName = ""; m.renaming = false; m.renameDraft = ""; m.controlsDraft = null;
  };
  m.selectPreset("a"); tree = render();
  const rowA = find(tree, el => el.type === "div" && el.props.className === "dpe-preset-list-row" && text(el).includes("A"));
  find(rowA, el => el.type === "button" && el.props.className === "dpe-preset-list-select").props.onClick(); tree = render();
  const rowB = find(tree, el => el.type === "div" && el.props.className === "dpe-preset-list-row" && text(el).includes("B"));
  button(rowB, "编辑").props.onClick(); tree = render();
  eq(text(find(tree, el => el.type === "div" && el.props.className === "dpe-preset-list-row" && text(el).includes("A"))).includes("已选择"), true, "编辑其他预设不改变当前应用");
  eq(text(find(tree, el => el.type === "div" && el.props.className === "dpe-preset-list-row" && text(el).includes("B"))).includes("已选择"), false, "编辑目标不会显示为当前应用");
  find(tree, el => el.type === Input && el.props["aria-label"] === "预设名称").props.onChange({ target: { value: "临时名称" } });
  tree = render(); eq(!!button(tree, "保存并应用"), true, "编辑中的修改显示保存并应用");
  button(tree, "取消").props.onClick(); tree = render();
  eq(box.isDirty(m), false, "取消编辑恢复已保存的预设基线");
  eq(!!button(tree, "应用"), true, "取消编辑后显示应用");
  eq(!!button(tree, "保存并应用"), false, "取消编辑后隐藏保存并应用");
  eq(text(find(tree, el => el.type === "div" && el.props.className === "dpe-preset-list-row" && text(el).includes("A"))).includes("已选择"), true, "取消编辑后保留原来的当前应用");
}
{
  // Selecting a preset to edit must not move the independent applied-preset marker.
  tree = render();
  const nativeRow = find(tree, el => el.type === "div" && el.props.className === "dpe-preset-list-row" && text(el).includes("DSH默认提示词"));
  find(nativeRow, el => el.type === "button" && el.props.className === "dpe-preset-list-select").props.onClick();
  tree = render();
  const rowB = find(tree, el => el.type === "div" && el.props.className === "dpe-preset-list-row" && text(el).includes("B"));
  button(rowB, "编辑").props.onClick(); tree = render();
  eq(text(find(tree, el => el.type === "div" && el.props.className === "dpe-preset-list-row" && text(el).includes("DSH默认提示词"))).includes("已选择"), true, "编辑预设时保留系统提示词原生项的当前应用");
  eq(text(find(tree, el => el.type === "div" && el.props.className === "dpe-preset-list-row" && text(el).includes("B"))).includes("已选择"), false, "未应用预设在编辑期间不标成当前应用");
  button(tree, "取消").props.onClick(); tree = render();
  eq(text(find(tree, el => el.type === "div" && el.props.className === "dpe-preset-list-row" && text(el).includes("DSH默认提示词"))).includes("已选择"), true, "取消编辑后仍保留原生项的当前应用");
}
{
  m.renaming = false; m.renameDraft = ""; m.presetName = "";
  m.selectPreset(null);
  const row = () => find(render(), el => el.props.className === "dpe-preset-list-row" && text(el).includes("系统提示词（原生）"));
  eq(!!button(row(), "删除"), true, "同名已保存预设有独立删除入口");
  const stateBeforeDelete = JSON.stringify(m.presetsData), selectedBeforeDelete = selected.length, postsBeforeDelete = posts.length;
  button(row(), "删除").props.onClick();
  let confirmation = find(render(), el => el.type === Modal && el.props.title === "删除预设");
  eq(text(confirmation).includes("系统提示词（原生）"), true, "删除确认显示目标名称");
  eq(text(confirmation).includes("个人提示词和系统改写正文均保留"), true);
  eq(selected.length, selectedBeforeDelete, "打开删除确认不切换编辑或选择对象");
  button(confirmation, "取消").props.onClick();
  eq(posts.length, postsBeforeDelete, "取消删除不写入");
  eq(JSON.stringify(m.presetsData), stateBeforeDelete, "取消保留预设及引用");
  button(row(), "删除").props.onClick();
  saveResult = null;
  await button(find(render(), el => el.type === Modal && el.props.title === "删除预设"), "删除").props.onClick();
  eq(!!find(render(), el => el.type === Modal && el.props.title === "删除预设"), true, "删除失败保留确认");
  saveResult = { ok: true };
  await button(find(render(), el => el.type === Modal && el.props.title === "删除预设"), "删除").props.onClick();
  eq(posts.at(-1), { action: "delete", id: "c" }, "始终删除行对应 ID，不依赖编辑对象");
  eq(!!find(render(), el => el.type === Modal && el.props.title === "删除预设"), false, "删除成功关闭确认");
  eq(!!button(find(render(), el => el.props.className === "dpe-preset-list-row" && text(el).includes("DSH默认提示词")), "删除"), false, "内置原生选项不可删除");
}
{
  m.selectPreset(null); m.setControlsDraft = value => { m.controlsDraft = value; };
  const baseControls = { version: 1, generatorVersion: 2, enabled: true, mode: "generated", options: { proactive: true, verify: true }, text: { head: "工作正文", tail: "核验正文" }, expectedRevision: "empty" };
  m.presetsData.basePreset = { name: "EM 基础预设", prompts: [], selection: {}, controls: baseControls };
  const baseRow = () => find(render(), el => el.props["data-builtin-preset"] === "base");
  const before = posts.length, original = JSON.stringify(m.presetsData);
  eq(text(baseRow()).includes("EM 基础预设"), true, "内置基础预设直接出现在列表");
  eq(!!button(baseRow(), "删除"), false, "未保存的内置入口没有删除动作");
  button(baseRow(), "编辑").props.onClick(); tree = render();
  eq(find(tree, el => el.type === Modal && el.props.className === "dpe-preset-editor-modal").props.open, true, "基础预设使用现有编辑浮窗");
  eq(m.renameDraft, "EM 基础预设", "直接带入预设名称");
  eq(m.controlsDraft, baseControls, "编辑带入完整的选项和正文");
  m.controlsDraft.options.proactive = false;
  eq(baseControls.options.proactive, true, "编辑草稿不修改内置定义");
  button(tree, "取消").props.onClick();
  eq(posts.length, before, "取消编辑不写入预设或正文");
  eq(m.controlsDraft, null, "取消丢弃内置编辑草稿");
  button(baseRow(), "应用").props.onClick(); await settle(); tree = render();
  eq(!!find(tree, el => el.type === Modal && el.props.title === "应用预设"), true, "基础预设应用先选择范围");
  eq(posts.length, before, "打开应用浮窗不提前创建基础预设");
  button(tree, "取消").props.onClick();
  eq(JSON.stringify(m.presetsData), original, "取消不修改数据和使用范围");
  saveResult = { id: "base-saved" }; assignError = "暂时失败";
  button(baseRow(), "应用").props.onClick(); await settle();
  button(render(), "全局").props.onClick(); button(render(), "应用").props.onClick(); await settle();
  eq(posts.at(-1).controls, baseControls, "确认后保存基础预设本身的完整设置");
  eq(assignments.at(-1), ["base-saved", "global", ""], "使用事务保存返回的ID应用");
  const savedCount = posts.length; assignError = null;
  button(render(), "重试应用").props.onClick(); await settle();
  eq(posts.length, savedCount, "基础预设应用失败重试不重复创建");
  m.presetsData.presets.push({ id: "base-saved", name: "EM 基础预设", prompts: [] });
  eq(!!baseRow(), false, "保存后使用普通预设行，不重复显示基础入口");
}
console.log(`简化管理页面：${count} assertions passed`);

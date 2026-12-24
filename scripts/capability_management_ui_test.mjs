import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

let count = 0;
const eq = (a, b, label) => { assert.deepEqual(a, b, label); count++; };
const initial = { capabilities: { ok: true, settingsRevision: "r1", capabilities: { approvalGrant: true, toolText: false, contextPolicy: false, guard: null, exemptSessions: [] },
  rows: [{ id: "dsh-prompt-easymanager-capabilities", status: "inactive", present: false, configuration: { enabled: false }, displayStatus: "disabled" }],
  management: [{ id: "dsh-prompt-easymanager-capabilities", editable: true }],
  context: { status: "native", name: "approval:policy", original: "native context", effective: "native context", source: "native approval", agentId: "a" },
}, patch: {} };
const states = [initial, false, null, {}, "", ""], refs = [];
let stateIndex = 0, refIndex = 0, factory;
const pending = [], calls = [];
const react = {
  createElement(type, props, ...children) { return { type, props: { ...props, children: children.flat(Infinity) } }; },
  useState(initial) { const i = stateIndex++; if (!(i in states)) states[i] = initial; return [states[i], value => { states[i] = typeof value === "function" ? value(states[i]) : value; }]; },
  useRef(initial) { const i = refIndex++; return refs[i] || (refs[i] = { current: initial }); }, useEffect() {},
};
runInNewContext(readFileSync(new URL("../client.editor.capabilities.js", import.meta.url), "utf8"), {
  window: { __ModuleLoader__: { load: registration => { factory = registration.factory; } } },
  fetch(url, options) { calls.push({ url, body: options.body && JSON.parse(options.body) }); return new Promise(resolve => pending.push((body, status = 200) => resolve({ ok: status < 400, status, json: async () => body }))); },
});
const api = { ui: new Proxy({}, { get: (_, key) => String(key) }), style: new Proxy({}, { get: () => ({}) }), routes: { capabilities: "/caps", patch: "/patch" } };
const ui = factory(() => react).create(api);
const render = () => { stateIndex = refIndex = 0; return ui.CapabilitiesBlock(); };
const nodes = tree => !tree || typeof tree !== "object" ? [] : [tree, ...(tree.props?.children || []).flatMap(nodes)];
const find = (tree, type, key, value) => nodes(tree).find(node => node.type === type && node.props[key] === value);
const respond = async (body, status = 200) => { pending.shift()(body, status); for (let i = 0; i < 12; i++) await Promise.resolve(); };

let tree = render();
eq(JSON.stringify(tree).includes("未运行"), true, "入口未加载时不把已勾参数展示为正在运行");
eq(JSON.stringify(tree).includes("启用后的参数"), true, "保留值明确属于启用后的参数");
eq(nodes(tree).some(node => node.type === "details" && node.props.open !== true), true, "诊断内容默认折叠，避免和运行参数混排");
states[0] = { ...initial, patch: { lastOperation: { outcome: "partial", reason: "部分目标未回滚" } } };
eq(render().props.children.some(node => node && node.props.role === "alert" && JSON.stringify(node).includes("部分目标未回滚")), true, "补丁部分失败在折叠区外显示摘要");
states[0] = initial;
eq(nodes(tree).some(node => node.type === "span" && node.props.children.includes("调整工具描述中的审批话术")), true, "开关有可见文案，不只提供无障碍标签");
find(tree, "Switch", "label", "调整工具描述中的审批话术").props.onChange();
eq(calls.length, 0, "改开关先改草稿，不立即改变模型输入");
tree = render();
const actions = nodes(tree).filter(node => node.type === "ActionButton");
eq(actions.map(node => node.props.children[0]), ["保存", "取消"], "按钮顺序固定");
actions[0].props.onClick();
eq(calls[0].body, { action: "settings", revision: "r1", toolText: true }, "只保存改过的字段与版本，不覆盖其他开关");
eq(find(render(), "Switch", "label", "行为增强入口").props.disabled, true, "保存期间禁止入口操作交错");
await respond({ ...initial.capabilities, settingsRevision: "r2", capabilities: { ...initial.capabilities.capabilities, toolText: true }, note: "saved" });
eq(Object.keys(states[3]).length, 0, "成功后清理草稿");
find(render(), "Switch", "label", "审批上下文说明").props.onChange();
tree = render(); nodes(tree).find(node => node.type === "ActionButton" && node.props.children[0] === "取消").props.onClick();
eq(calls.length, 1, "取消不写服务器");
eq(find(render(), "Switch", "label", "审批上下文说明").props.checked, false);

find(render(), "Switch", "label", "行为增强入口").props.onChange();
eq(calls[1].body, { action: "entry", id: "dsh-prompt-easymanager-capabilities", enabled: true }, "入口操作不夹带数据设置");
await respond({ ...initial.capabilities, management: [{ id: "dsh-prompt-easymanager-capabilities", editable: true, lastChange: { enabled: true, application: "restart-required", changed: true } }], restartRequired: true, operation: { application: "restart-required" } });
tree = render();
eq(find(tree, "Switch", "label", "行为增强入口").props.checked, true, "等待重启时保留保存的开关意图");
eq(JSON.stringify(tree).includes("配置已保存，等待重启"), true);
eq(JSON.stringify(tree).includes("当前进程：未加载"), true, "保存不能冒充已加载");

find(render(), "Switch", "label", "审批上下文说明").props.onChange();
tree = render(); nodes(tree).find(node => node.type === "ActionButton" && node.props.children[0] === "保存").props.onClick();
await respond({ ok: false, error: "disk full" }, 500);
eq(find(render(), "Switch", "label", "审批上下文说明").props.checked, true, "失败保留草稿便于重试");
eq(JSON.stringify(render()).includes("disk full"), true);
eq(JSON.stringify(render()).includes("native context"), true, "原生与实际 context 都可查看");
find(render(), "Input", "aria-label", "续跑上限").props.onChange({ target: { value: "7" } });
tree = render();
eq(nodes(tree).find(node => node.type === "ActionButton" && node.props.children[0] === "保存").props.disabled, true, "非法上限在页面阻止提交");
states[0] = { ...initial, capabilities: { ...initial.capabilities, support: { toolText: { supported: false, reason: "新版不支持工具说明调整" }, contextPolicy: { supported: false, reason: "新版不支持上下文调整" } } } };
states[3] = {};
eq(find(render(), "Switch", "label", "调整工具描述中的审批话术").props.disabled, true, "宿主不支持时不能新开启");
eq(JSON.stringify(render()).includes("新版不支持工具说明调整"), true, "页面显示当前宿主的具体边界");
states[0].capabilities.capabilities = { ...initial.capabilities.capabilities, toolText: true };
eq(find(render(), "Switch", "label", "调整工具描述中的审批话术").props.disabled, false, "不支持时仍允许关闭旧配置");
find(render(), "Button", "key", "refresh").props.onClick();
await respond(initial.capabilities);
await respond({ ok: false, reason: "当前版本没有可用补丁锚点" });
eq(JSON.stringify(render()).includes("当前版本没有可用补丁锚点"), true, "补丁不可用显示真实原因");
eq(!!find(render(), "Switch", "label", "行为增强入口"), true, "补丁不可用不遮挡能力管理");
find(render(), "Button", "key", "refresh").props.onClick();
await respond(initial.capabilities);
await respond({ error: "patch offline" }, 503);
eq(JSON.stringify(render()).includes("patch offline"), true, "补丁 HTTP 失败仍明确显示");
eq(!!find(render(), "Switch", "label", "行为增强入口"), true, "补丁 HTTP 失败保留已读取的能力管理");
console.log(`页面能力操作界面测试：${count} 通过`);

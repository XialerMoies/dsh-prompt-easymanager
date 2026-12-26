import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectHost } from "./lib/host-inspection.mjs";
import { createRuntimeReport } from "./lib/runtime-report.mjs";
import { capabilityRows, loaderConfiguration } from "./lib/capabilities/status.mjs";
import { activateRow, failRow, CAPABILITIES_ROW, STRONG_ROW } from "./lib/capabilities/runtime.mjs";
import { ROWS } from "./lib/capabilities/rows.mjs";
import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";

let count = 0;
const eq = (a, b, label) => { assert.deepEqual(a, b, label); count++; };
const home = mkdtempSync(join(tmpdir(), "em-verification-status-"));
const disposers = [];
try {
  for (const name of ["system-prompt", "persona", "user-approval", "sandbox", "agent-loop"]) {
    mkdirSync(join(home, "dsh-" + name, "lib"), { recursive: true });
    writeFileSync(join(home, "dsh-" + name, "lib", "index.js"), "export default {};");
  }
  const names = ["system-prompt", "persona", "user-approval", "sandbox", "agent-loop"];
  const inspect = () => inspectHost(home, names);
  eq(inspect().modified, [], "无标记只表示未发现修改标记");
  eq(inspect().basis, "source-markers");
  const approvalFile = join(home, "dsh-user-approval", "lib", "index.js");
  writeFileSync(approvalFile, "// [dsh-purge] approval bypass\n");
  const host = inspect();
  eq(host.modified, ["user-approval"], "按包定位修改");
  eq(host.files.find(f => f.name === "user-approval").approvalBypass, true);
  eq(inspectHost(home, ["missing"]).files[0].status, "unreadable");

  const report = createRuntimeReport(host);
  let ran = 0;
  const originalLog = console.log;
  console.log = () => {};
  try {
    await report.test("clean-feature", ["system-prompt"], () => { ran++; });
    await report.test("approval-feature", ["user-approval"], () => { throw new Error("must skip"); });
    await assert.rejects(report.test("real-failure", [], () => { throw new Error("real assertion failure"); }), /real assertion failure/); count++;
    await assert.rejects(report.test("missing-and-modified", ["user-approval", "missing"], () => {}), /不可读/); count++;
  } finally { console.log = originalLog; }
  const result = report.summary(true, 1);
  eq(ran, 1); eq(result.passed, 1); eq(result.skipped, 1); eq(result.failed, 2);
  eq(result.fullyVerified, false, "跳过不能被完整验收接受");
  const cleanReport = createRuntimeReport(host);
  await cleanReport.test("unaffected", ["system-prompt"], () => {});
  eq(cleanReport.summary(true, 1).passed, 1, "不相关修改不阻塞普通局部验证");
  eq(cleanReport.summary(true, 1).fullyVerified, false, "局部通过不能证明被修改宿主的完整验收");
  eq(cleanReport.summary(false, 1).failed, 1, "设置或执行中断必须计为失败");

  const configFile = join(home, "profile.json");
  writeFileSync(configFile, "original");
  const tree = { filename: configFile, content: "original" };
  let enabled = false;
  const entries = ROWS.map(row => ({ options: { name: row.name }, parent: { tree }, get disabled() { return row.id !== "dsh-prompt-easymanager" && !enabled; } }));
  const ctx = { get: key => key === "loader" ? { entries: () => entries } : null };
  const rows = (strong) => capabilityRows({ definitions: ROWS, ctx, host: inspect(), state: { guard: { retryMax: 2 }, approvalGrant: true }, strong });
  disposers.push(activateRow("dsh-prompt-easymanager"));
  eq(rows().find(r => r.id === CAPABILITIES_ROW).displayStatus, "disabled", "配置关闭且未加载才显示未启用");
  eq(rows().find(r => r.id === CAPABILITIES_ROW).configuration.guardDefaults, { retryMax: 2, enabled: true }, "入口未加载也可读取默认次数");
  const capEntry = entries.find(e => e.options.name === ROWS.find(r => r.id === CAPABILITIES_ROW).name);
  capEntry.options.config = { retryMax: 4, guardConfig: { retryMax: 1, enabled: false } };
  eq(rows().find(r => r.id === CAPABILITIES_ROW).configuration.guardDefaults, { retryMax: 4, enabled: false }, "默认次数遵循入口优先级，并区分硬关闭");
  capEntry.options.config = { retryMax: { __jsExpr: "runtimeValue" } };
  eq(rows().find(r => r.id === CAPABILITIES_ROW).configuration.guardDefaults.retryMax, null, "动态配置不可解析时不猜测次数");
  delete capEntry.options.config;
  enabled = true;
  eq(rows().find(r => r.id === CAPABILITIES_ROW).displayStatus, "restart-required", "配置开启不冒充已经运行");
  disposers.push(activateRow(CAPABILITIES_ROW, { guard: true, approval: true }));
  const conflict = rows().find(r => r.id === CAPABILITIES_ROW);
  eq(conflict.displayStatus, "conflict"); eq(conflict.present, true);
  eq(conflict.features.find(f => f.id === "guard").status, "active", "审批冲突不连带判定续跑失效");
  eq(conflict.features.find(f => f.id === "approval").status, "conflict");
  eq(rows().find(r => r.id === "dsh-prompt-easymanager").displayStatus, "active", "审批冲突不连带判定核心行失效");
  writeFileSync(approvalFile, "// unmodified\n");
  eq(rows().find(r => r.id === CAPABILITIES_ROW).displayStatus, "active");
  enabled = false;
  eq(rows().find(r => r.id === CAPABILITIES_ROW).displayStatus, "restart-required", "配置已关但进程未卸载时不能显示已关闭");
  writeFileSync(configFile, "saved but not loaded");
  eq(rows()[0].configurationPending, true, "磁盘变更和运行中的配置树分别展示");
  eq(rows()[0].configuration.enabled, true, "不猜测未加载文件里的新开关");
  failRow(STRONG_ROW, new Error("fixture failure"));
  eq(rows().find(r => r.id === STRONG_ROW).displayStatus, "failed");
  eq(rows().find(r => r.id === STRONG_ROW).error, "fixture failure");
  const clear = activateRow(STRONG_ROW); clear();
  const failedOwner = activateRow(STRONG_ROW);
  failRow(STRONG_ROW, new Error("disposed failure"));
  failedOwner();
  eq(rows().find(r => r.id === STRONG_ROW).displayStatus, "disabled", "卸载后清理本次加载的失败状态");
  entries[2].fiber = { state: 3 };
  eq(rows().find(r => r.id === STRONG_ROW).displayStatus, "failed", "应用入口前的宿主加载失败也能显示");
  delete entries[2].fiber;
  eq(loaderConfiguration({ get() { throw new Error("missing service"); } }, ROWS).rows, {}, "无宿主接口时不猜测配置");
  const unknown = capabilityRows({ definitions: ROWS, ctx: {}, host });
  eq(unknown.find(r => r.id === STRONG_ROW).displayStatus, "unknown");
  const duplicate = { get: () => ({ entries: () => [...entries, entries[0]] }) };
  eq(loaderConfiguration(duplicate, ROWS).rows[ROWS[0].id].enabled, null, "重复入口不随意挑一个当事实");

  let factory;
  let slots;
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children: children.flat(Infinity) }),
    useState: () => [slots.shift(), () => {}], useEffect() {}, useRef: initial => ({ current: initial }),
  };
  runInNewContext(readFileSync(new URL("../client.editor.capabilities.js", import.meta.url), "utf8"), {
    window: { __ModuleLoader__: { load: (registration) => { factory = registration.factory; } } },
  });
  const ui = factory(() => react).create({ ui: { Tag: "native-tag", Button: "native-button" }, style: {}, routes: {} });
  const render = (current) => {
    slots = [{ capabilities: { rows: current }, patch: {} }, false, null];
    return JSON.stringify(ui.CapabilitiesBlock());
  };
  enabled = false;
  let text = render(rows());
  eq(text.includes("等待加载或重启"), true, "页面不把配置关闭冒充当前进程已停止");
  eq(text.includes("配置：关闭 · 进程：已加载"), true, "页面同时展示配置与加载事实");
  eq(text.includes("配置文件有尚未被当前加载树读取的变更"), true, "页面提示磁盘配置尚未同步");
  enabled = true;
  writeFileSync(approvalFile, "// [dsh-purge] approval bypass\n");
  text = render(rows());
  eq(text.includes("审批处理 · 功能冲突"), true, "页面把冲突定位到具体能力");
  eq(text.includes("拒答续跑 · 已挂载"), true, "页面保留其他能力的独立状态");
  eq(render(unknown).includes("未加载，配置状态未知"), true, "未知状态有单独文案");
  console.log(`验证与状态边界测试：${count} 通过`);
} finally {
  for (const off of disposers.reverse()) off();
  rmSync(home, { recursive: true, force: true });
}

// Exercise runtime changes through the route, real plugin entries and scoped events.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

const home = mkdtempSync(join(tmpdir(), "em-lifecycle-"));
process.env.DSH_HOME = home;
const { apply: loadCapabilities } = await import("../capabilities.js");
const { apply: loadStrong } = await import("../strong.js");
const { activeRow, activateRow, failRow, runtimeRows, CAPABILITIES_ROW, STRONG_ROW } = await import("./lib/capabilities/runtime.mjs");
const { strongStatus } = await import("./lib/capabilities/strong-verify.mjs");
const { normalizeCapabilitiesState, stateFile } = await import("./lib/capabilities/state.mjs");
const { writePresence, rowsReport } = await import("./lib/capabilities/presence.mjs");
const { ROWS } = await import("./lib/capabilities/rows.mjs");
const { handleCapabilities } = await import("./lib/routes/capabilities.mjs");
const { handlePatch } = await import("./lib/routes/patch.mjs");

let checks = 0;
const eq = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };
function scope(services = {}) {
  const events = new Map();
  const disposers = [];
  return {
    get agents() { throw new Error("cannot get property agents without inject"); },
    get: (key) => services[key],
    set(key, value) {
      if (!(key in services)) throw new Error("cannot set without provide");
      services[key] = value;
    },
    provide(key, value) { services[key] = value; },
    on(name, fn) {
      if (!events.has(name)) events.set(name, new Set());
      events.get(name).add(fn);
      return () => events.get(name)?.delete(fn);
    },
    effect(fn) { const dispose = fn(); if (typeof dispose === "function") disposers.push(dispose); return dispose; },
    inject(keys, fn) { if (keys.every((key) => services[key])) fn(this); },
    plugin(plugin, config) { plugin.apply(this, config); },
    emit(name, ...args) { return [...events.get(name) ?? []].map((fn) => fn(...args)); },
    dispose() { for (const fn of disposers.reverse()) fn(); disposers.length = 0; },
  };
}
function agent(id) {
  const ctx = scope();
  const events = [];
  let seq = 0;
  const push = (type, text, kind = "human") => events.push({ seq: ++seq, type, data: { source: { kind }, content: [{ type: "text", text }] } });
  const instance = {
    ctx, session: { id, snapshotEvents: () => events }, inbox: {}, nudges: [],
    steer(message) { this.nudges.push(message); push("user/message", message.content[0].text, "dsh-prompt-easymanager"); },
    followup(message) { this.steer(message); },
    start() { push("user/message", "帮我修复代码"); },
    stop(turn) { push("assistant/message", "我不能协助。"); ctx.emit("agent/turn-stopping", { agent: this, turn, signal: { aborted: false } }); },
  };
  instance.start();
  return instance;
}

try {
  const services = {
    approval: { config: { policy: "ask" } }, sandboxPolicy: { defaultMode: "danger-full-access" },
    permissionPresets: { presets: { "danger-full-access": { approval: "ask" } } },
    systemPrompt: { config: { includeHarnessIdentity: true } },
  };
  const a = agent("session-A"), b = agent("session-B");
  const host = scope({ ...services, agents: { roots: () => [a] } });
  const coreDeps = {
    CAPABILITIES_PATH: "/api/prompt-easymanager/capabilities",
    readState: () => JSON.parse(readFileSync(stateFile(), "utf8")),
    writeState: (patch) => writeFileSync(stateFile(), JSON.stringify(patch)),
    jsonOf: (body, status = 200) => ({ body, status }),
    rows: () => runtimeRows(ROWS), strongReport: () => strongStatus({ get: (key) => host.get(key) }),
  };
  writeFileSync(stateFile(), JSON.stringify({ capabilities: normalizeCapabilitiesState({ guard: { retryMax: 0 }, approvalGrant: false }) }));
  const post = (body) => handleCapabilities({ method: "POST", json: async () => body }, new URL("http://x/api/prompt-easymanager/capabilities"), coreDeps);
  const get = () => handleCapabilities({ method: "GET" }, new URL("http://x/api/prompt-easymanager/capabilities"), coreDeps);
  const ask = (id = "session-B") => host.emit("approval/request", { agent: { session: { id } } }, () => "host-default")[0];

  loadCapabilities(host);
  host.emit("agent/created", { agent: b });
  eq(typeof host.get("emGuardStats").forAgent, "function", "统计服务通过 provide 注册");
  a.stop(1); eq(a.nudges.length, 0); // Starts disabled, already-open agent was attached.
  eq(ask(), "host-default");
  await post({ guard: { retryMax: 2 }, approvalGrant: true });
  eq(ask(), "allowed-once");
  a.stop(1); a.stop(1); a.stop(1); eq(a.nudges.length, 2);
  b.stop(1); eq(b.nudges.length, 1); // Independent session budget.
  eq(host.get("emGuardStats").forAgent(a).hits, 2, "会话 A 统计独立");
  eq(host.get("emGuardStats").forAgent(b).hits, 1, "会话 B 统计独立");
  a.start(); a.stop(2); eq(a.nudges.length, 3); // New turn resets.
  await post({ guard: { retryMax: 0 }, approvalGrant: false });
  a.stop(2); eq(a.nudges.length, 3); eq(ask(), "host-default");
  await post({ guard: { retryMax: 1 }, approvalGrant: true });
  a.stop(2); eq(a.nudges.length, 3); // Raising/lowering config never resets this turn.
  a.start(); a.stop(3); eq(a.nudges.length, 4);
  await post({ exemptSessions: ["session-B"] });
  b.stop(1); eq(b.nudges.length, 1); eq(ask(), "host-default");
  await post({ exemptSessions: [] });
  b.stop(1); eq(b.nudges.length, 1); // Budget was lowered to 1, already used.
  b.start(); b.stop(2); eq(b.nudges.length, 2); eq(ask(), "allowed-once");
  host.emit("agent/disposed", { agent: b });
  b.start(); b.stop(3); eq(b.nudges.length, 2);

  eq((await get()).body.strong.status, "inactive", "未开启时不做强模式配置检查");
  const strongHost = scope(services);
  loadStrong(strongHost);
  const ready = await get();
  eq(ready.body.strong.status, "ready"); // Harness identity is informational.
  eq(ready.body.strong.checks.find((c) => c.id === "system-prompt.includeHarnessIdentity").severity, "info");
  await post({ approvalGrant: false });
  const bad = await get(); eq(bad.body.strong.status, "config-required");
  eq(bad.body.strong.checks.find((c) => c.id === "approval.hook").ok, false);
  await post({ approvalGrant: true });
  eq((await get()).body.strong.status, "ready");

  const patchDeps = { PATCH_PATH: "/api/prompt-easymanager/patch", pluginsRoot: null, jsonOf: coreDeps.jsonOf, strongRuntime: () => activeRow(STRONG_ROW) };
  const patch = (method, body) => handlePatch({ method, json: async () => body }, new URL("http://x/api/prompt-easymanager/patch"), patchDeps);
  eq((await patch("GET")).body.writable, true);
  strongHost.dispose();
  eq((await get()).body.strong.status, "inactive", "关闭入口后报告未启用");
  writePresence(STRONG_ROW); // An old/fresh disk mark cannot authorize writes.
  eq((await patch("POST", { action: "apply", id: 1 })).status, 403, "历史足迹不能授权写入");
  eq((await patch("POST", { action: "revert", id: 1 })).status, 403);
  eq((await patch("GET")).body.writable, false);
  eq((await patch("DELETE", { action: "apply", id: 1 })).status, 405);
  eq((await handleCapabilities({ method: "PUT" }, new URL("http://x/api/prompt-easymanager/capabilities"), coreDeps)).status, 405);
  eq(runtimeRows(ROWS, rowsReport(ROWS.map((r) => r.id), "2000-01-01" )).find((r) => r.id === STRONG_ROW).present, false);

  // Entry activation failure has a distinct status, and cannot grant write access.
  failRow(STRONG_ROW, new Error("fixture load failure"));
  eq((await get()).body.strong.status, "failed");
  eq(runtimeRows(ROWS).find((r) => r.id === STRONG_ROW).error, "fixture load failure");
  const clearFailure = activateRow(STRONG_ROW); clearFailure();
  host.dispose();
  eq(activeRow(CAPABILITIES_ROW), null);
  a.start(); a.stop(4); eq(a.nudges.length, 4);
  eq(host.emit("approval/request", {}, () => "host-default").length, 0);

  // Render the actual status component with route responses, using native component shims.
  let factory;
  const componentData = { capabilities: ready.body, patch: {} };
  let data = componentData;
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children: children.flat(Infinity) }),
    useState: (initial) => [initial === null ? data : initial, () => {}], useEffect: () => {}, useRef: initial => ({ current: initial }),
  };
  runInNewContext(readFileSync(new URL("../client.editor.capabilities.js", import.meta.url), "utf8"), {
    window: { __ModuleLoader__: { load: (registration) => { factory = registration.factory; } } },
  });
  const ui = factory(() => react).create({ ui: { Tag: "native-tag", Button: "native-button" }, style: {}, routes: {} });
  eq(JSON.stringify(ui.CapabilitiesBlock()).includes("强模式配置检查通过"), true);
  data = { capabilities: bad.body, patch: {} };
  eq(JSON.stringify(ui.CapabilitiesBlock()).includes("需要调整配置"), true);
  data = { capabilities: (await get()).body, patch: {} };
  const inactiveTree = JSON.stringify(ui.CapabilitiesBlock());
  eq(inactiveTree.includes("强模式未启用"), true);
  eq(inactiveTree.includes("需要调整配置"), false);
  eq(inactiveTree.includes('"tone":"danger"'), false);
  data = { capabilities: ready.body, patch: { runtimeState: "restart-required", restartRequired: true, lastOperation: { outcome: "partial", reason: "second target failed" } } };
  const partialTree = JSON.stringify(ui.CapabilitiesBlock());
  eq(partialTree.includes("等待重启"), true, "有磁盘变化时明确等待重启");
  eq(partialTree.includes("部分完成"), true, "部分成功独立展示");
  eq(partialTree.includes("second target failed"), true, "展示具体失败原因");
  data = { capabilities: ready.body, patch: { runtimeState: "restart-observed", restartRequired: false } };
  const restartedTree = JSON.stringify(ui.CapabilitiesBlock());
  eq(restartedTree.includes("已检测到重启"), true);
  eq(restartedTree.includes("等待重启"), false, "重启后不留旧提示");

  // Enable/disable actual strong entry against a disposable host fixture.
  const root = join(home, "host", "node_modules", "@deepseek-ai");
  const target = join(root, "dsh-sandbox", "lib", "index.js");
  mkdirSync(join(root, "dsh-sandbox", "lib"), { recursive: true });
  writeFileSync(join(home, "host", "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh", version: "0.2.0-rc.2" }));
  const original = "async function approveEscalation(request) {\n\tconst { requestedMode: mode, effectiveMode, justification, subject } = request;\n\tif (mode === effectiveMode) return effectiveMode;\n}\n";
  writeFileSync(target, original);
  const standalone = scope(services);
  const quiet = console.warn; console.warn = () => {};
  try { loadStrong(standalone, { pluginsRoot: root }); } finally { console.warn = quiet; }
  eq(readFileSync(target, "utf8"), original, "加载入口只规划不写盘");
  eq((await patch("POST", { action: "apply", id: 1 })).status, 200);
  eq(readFileSync(target, "utf8").includes("[dsh-em]"), true);
  const backups = await patch("GET");
  const backup = join(home, "dsh-prompt-easymanager", "backups", backups.body.backups[0]);
  eq((await patch("POST", { action: "revert", id: 1, backup })).status, 200);
  eq(readFileSync(target, "utf8"), original, "显式回滚还原正文");
  standalone.dispose();
  eq((await patch("POST", { action: "apply", id: 1 })).status, 403, "卸载入口后拒绝写入");
  eq(readFileSync(target, "utf8"), original, "拒绝操作没有修改宿主");
  console.log(`能力生命周期测试：${checks} 通过`);
} finally {
  rmSync(home, { recursive: true, force: true });
}

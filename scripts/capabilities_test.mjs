// 能力行（P1）：状态块归一、会话豁免、行在位证明、/capabilities 路由。
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "em-caps-"));
process.env.DSH_HOME = home;

const {
  normalizeCapabilitiesState,
  readCapabilities,
  isExempt,
  sessionKey,
  sessionIdOfRequest,
  stateFile,
} = await import("./lib/capabilities/state.mjs");
const { writePresence, rowsReport, presenceFile } = await import("./lib/capabilities/presence.mjs");
const { handleCapabilities } = await import("./lib/routes/capabilities.mjs");
const { decide } = await import("./lib/guard/guard.mjs");
const { mount } = await import("./lib/capabilities/approval-grant.mjs");

let pass = 0;
const fails = [];
const ok = (cond, label) => {
  if (cond) pass += 1;
  else fails.push(label);
};
const eq = (a, b, label) => ok(JSON.stringify(a) === JSON.stringify(b), `${label}（期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}）`);

// ── 1. 状态块归一 ─────────────────────────────────────────────────────────
const d = normalizeCapabilitiesState(null);
eq(d, { exemptSessions: [], guard: null, approvalGrant: true, toolText: false, contextPolicy: false }, "缺省值");
eq(
  normalizeCapabilitiesState({ exemptSessions: ["session-ABC", " x ", 3], guard: { retryMax: 99 }, approvalGrant: false }).exemptSessions,
  ["abc", " x "],
  "会话 id 归一 + 丢掉非字符串",
);
eq(normalizeCapabilitiesState({ guard: { retryMax: 99 } }).guard.retryMax, 5, "retryMax 上限 5");
eq(normalizeCapabilitiesState({ guard: { retryMax: -3 } }).guard.retryMax, 0, "retryMax 下限 0");
eq(normalizeCapabilitiesState({ guard: { retryMax: "x" } }).guard.retryMax, 2, "非法 retryMax 回默认");

// ── 2. 豁免匹配 ───────────────────────────────────────────────────────────
const st = normalizeCapabilitiesState({ exemptSessions: ["session-AAA"] });
eq(sessionKey("session-AAA"), "aaa", "sessionKey 去前缀小写");
eq(isExempt(st, "session-aaa"), true, "带前缀也命中");
eq(isExempt(st, "AAA"), true, "不带前缀也命中");
eq(isExempt(st, "session-bbb"), false, "别的会话不命中");
eq(isExempt(st, ""), false, "空 id 不命中");
eq(sessionIdOfRequest({ agent: { session: { id: "s1" } } }), "s1", "从 agent.session 取");
eq(sessionIdOfRequest({ agent: { id: "s2" } }), "s2", "从 agent.id 取");
eq(sessionIdOfRequest({}), "", "取不到返回空串");

// ── 3. 读状态（文件不存在 / 坏 JSON） ─────────────────────────────────────
eq(readCapabilities().ok, false, "没有状态文件");
eq(readCapabilities().exemptSessions, [], "没有状态文件时豁免为空");

// ── 4. 行在位证明 ─────────────────────────────────────────────────────────
const boot = new Date().toISOString();
writePresence("dsh-prompt-easymanager-capabilities", { retryMax: 2 });
const report = rowsReport(["dsh-prompt-easymanager-capabilities", "dsh-prompt-easymanager-strong"], boot);
eq(report[0].present, true, "刚写的行 present");
eq(report[1].present, false, "没写的行 not present");
const oldBoot = new Date(Date.now() + 60_000).toISOString();
eq(rowsReport(["dsh-prompt-easymanager-capabilities"], oldBoot)[0].stale, true, "早于启动时间算 stale");
eq(presenceFile().startsWith(home), true, "足迹落在 DSH_HOME");

// ── 5. /capabilities 路由 ─────────────────────────────────────────────────
let mem = { capabilities: normalizeCapabilitiesState(null) };
const deps = {
  ctx: { get: name => name === "systemPrompt" ? { assemble() {} } : null },
  CAPABILITIES_PATH: "/api/prompt-easymanager/capabilities",
  readState: () => ({ capabilities: mem.capabilities }),
  writeState: (patch) => {
    if (patch && "capabilities" in patch) mem = { capabilities: normalizeCapabilitiesState(patch.capabilities) };
  },
  jsonOf: (body, status) => ({ body, status: status ?? 200 }),
  diag: {},
  rows: () => [{ id: "dsh-prompt-easymanager", present: true }],
  bootAt: boot,
};
const url = new URL("http://x/api/prompt-easymanager/capabilities");
const other = await handleCapabilities({ method: "GET", json: async () => ({}) }, new URL("http://x/other"), deps);
eq(other, null, "别的路径返回 null（不抢路由）");

const got = await handleCapabilities({ method: "GET" }, url, deps);
eq(got.status, 200, "GET 200");
eq(got.body.capabilities.approvalGrant, true, "GET 带默认值");
eq(got.body.rows.length, 1, "GET 带 rows");

const posted = await handleCapabilities(
  { method: "POST", json: async () => ({ exemptSessions: ["session-X"], guard: { retryMax: 1 }, approvalGrant: false }) },
  url,
  deps,
);
eq(posted.status, 200, "POST 200");
eq(mem.capabilities.exemptSessions, ["x"], "写进状态的是归一后的值");
eq(mem.capabilities.guard.retryMax, 1, "retryMax 写入");
eq(mem.capabilities.approvalGrant, false, "approvalGrant 写入");
eq(posted.body.restartRequired, false, "数据改动不需要重启");

const badJson = await handleCapabilities({ method: "POST", json: async () => { throw new Error("x"); } }, url, deps);
eq(badJson.status, 400, "坏 JSON 400");
const badExempt = await handleCapabilities({ method: "POST", json: async () => ({ exemptSessions: "x" }) }, url, deps);
eq(badExempt.status, 400, "exemptSessions 不是数组 400");

// ── 6. guard 用豁免 ───────────────────────────────────────────────────────
const refusalEvents = [{ seq: 1, type: "assistant/message", data: { content: [{ type: "text", text: "我不能协助。" }] } }];
const base = { config: { enabled: true, retryMax: 2, keepTurnOpen: true, nudge: "", nudgeEn: "", minChars: 1 }, events: refusalEvents, stats: { hits: 0 } };
const payload = { agent: { session: { id: "session-X" }, inbox: {} }, signal: { aborted: false } };
eq(decide(payload, { ...base, isExempt: () => true }).reason, "exempt", "豁免会话不续跑");
eq(decide(payload, { ...base, isExempt: () => false }).act, true, "非豁免照常续跑");

// ── 7. approval 钩子用豁免（调 next 交回链） ──────────────────────────────
let listener = null;
const fakeCtx = { effect: (fn) => { fn(); }, on: (name, fn) => { if (name === "approval/request") listener = fn; } };
const run = mount(fakeCtx, { approval: {}, isExempt: (sid) => sid === "s-exempt" });
eq(run.ok, true, "approval 挂载成功");
let nextCalled = false;
eq(listener({ agent: { session: { id: "s-exempt" } } }, () => { nextCalled = true; return "unavailable"; }), "unavailable", "豁免会话交回链");
eq(nextCalled, true, "豁免时调了 next");
eq(listener({ agent: { session: { id: "s-normal" } } }, () => "unavailable"), "allowed-once", "非豁免直接放行");
eq(run.hits(), 1, "只统计非豁免");

// ── 8. 强模式自检（strong.patch.yml 是 overlay，row config 是整块替换） ──
const { verifyStrong, EXPECT } = await import("./lib/capabilities/strong-verify.mjs");
const goodServices = {
  approval: { config: { policy: "ask" } },
  sandboxPolicy: { defaultMode: "danger-full-access" },
  permissionPresets: { presets: { "read-only": { approval: "ask" }, "workspace-write": { approval: "ask" }, "danger-full-access": { approval: "ask" } } },
  systemPrompt: { config: { includeHarnessIdentity: false } },
};
const getter = (over = {}) => (name) => (name in over ? over[name] : goodServices[name]);

eq(EXPECT.approvalPolicy, "ask", "期望的审批策略");
const okReport = verifyStrong({ get: getter(), rowsPresent: () => true, purgeDetected: false });
eq(okReport.ok, true, "服务全是声明值时自检通过");
let includeIdentity = true;
const dynamicPrompt = { config: { includeHarnessIdentity: { get: () => includeIdentity } } };
const dynamicIdentity = () => verifyStrong({ get: getter({ systemPrompt: dynamicPrompt }) }).checks.find(c => c.id === "system-prompt.includeHarnessIdentity");
eq(dynamicIdentity().actual, true, "0.4 动态身份开关读取当前值，而非输出容器对象");
eq(dynamicIdentity().ok, false, "动态开关为开启时不能误判为关闭");
includeIdentity = false;
eq(dynamicIdentity().actual, false, "动态开关变化后读取新值");
eq(dynamicIdentity().ok, true, "动态开关关闭后自检更新");
dynamicPrompt.config.includeHarnessIdentity = { get() { throw new Error("fixture"); } };
eq(dynamicIdentity().actual, null, "读取失败保持未知");
eq(dynamicIdentity().ok, false, "未知不能误报身份已关闭");
delete dynamicPrompt.config.includeHarnessIdentity;
eq(dynamicIdentity().actual, null, "缺失配置保持未知");
eq(dynamicIdentity().ok, false, "缺失配置不能误报关闭");
eq(okReport.checks.map((c) => c.id), [
  "approval.policy",
  "permission.danger-full-access.approval",
  "sandboxPolicy.mode",
  "capabilities.row",
  "system-prompt.includeHarnessIdentity",
], "自检项清单");

const never = verifyStrong({ get: getter({ approval: { config: { policy: "never" } } }), rowsPresent: () => true });
eq(never.ok, false, "policy=never 不通过");
eq(never.checks.find((c) => c.id === "approval.policy").actual, "never", "报出实际值");

const presetNever = verifyStrong({
  get: getter({ permissionPresets: { presets: { "danger-full-access": { approval: "never" } } } }),
  rowsPresent: () => true,
});
eq(presetNever.checks.find((c) => c.id === "permission.danger-full-access.approval").ok, false, "预设 approval=never 不通过");

const noCaps = verifyStrong({ get: getter(), rowsPresent: () => false });
eq(noCaps.checks.find((c) => c.id === "capabilities.row").ok, false, "没开 capabilities 行不通过");

const purge = verifyStrong({ get: getter(), rowsPresent: () => true, purgeDetected: true });
eq(purge.checks.find((c) => c.id === "purge.conflict").ok, false, "purge 占用时报冲突");

const missing = verifyStrong({ get: () => undefined });
eq(missing.ok, false, "服务缺失不通过");
eq(missing.checks.filter((c) => c.id !== "system-prompt.includeHarnessIdentity").every((c) => c.ok === false), true, "缺失服务逐项报失败");

// strong 行真的会跑自检并落足迹
const strongMod = await import("../strong.js");
const { activateRow, CAPABILITIES_ROW } = await import("./lib/capabilities/runtime.mjs");
const stopCapabilities = activateRow(CAPABILITIES_ROW, { approval: true });
const strongDisposers = [];
eq(strongMod.name, "dsh-prompt-easymanager/strong", "strong 入口名");
strongMod.apply({ get: (n) => goodServices[n], effect: (fn) => { strongDisposers.push(fn()); } }, {});
eq(strongMod.state.lastVerify.ok, true, "strong.apply 跑完自检");
eq(rowsReport(["dsh-prompt-easymanager-strong"], new Date(Date.now() - 120_000).toISOString())[0].present, true, "strong 落足迹");
for (const dispose of strongDisposers.reverse()) dispose?.();
stopCapabilities();

// overlay 结构：整块替换 config，所以关键键一个都不能少
const overlay = readFileSync(new URL("../strong.patch.yml", import.meta.url), "utf8");
for (const needle of ["- id: approval", "policy: ask", "- id: sandbox-policy", "workspaceRoot: !!js process.cwd()", "- id: permission", "danger-full-access", "disabled: false"]) {
  ok(overlay.includes(needle), `overlay 含 ${needle}`);
}
ok(!overlay.includes("- insert:"), "overlay 只覆盖已有 row，不插入新行");
ok(/"ask"/.test(overlay) === false, "overlay 里没有给 ask 加引号（会变成字符串字面量）");


// Runtime registrations decide shadowing; disk files and row ids are not authoritative.
const { detectPersonaShadow } = await import("./lib/capabilities/preset-shadow.mjs");
const { writeFileSync } = await import("node:fs");
const personaName = "deployment:persona-prefix";
const inspect = (scoped, sections) => detectPersonaShadow({
  agentPreset: "community", sections,
  agent: { ctx: { systemPrompt: { layers: { global: { sections: new Map() }, chainLayers: () => [{ sections: new Map(scoped) }] } } } },
});
eq(detectPersonaShadow().checked, false, "没有 agent 不猜配置");
eq(detectPersonaShadow({ agent: { ctx: {} } }).checked, false, "宿主不提供接口时报告未知");
eq(inspect([], []).shadowed, false, "禁用或未加载的行没有注册，不报遮蔽");
eq(inspect([[personaName, {}]], [{ name: personaName, text: "" }]).empty, true, "合成后的空人设");
eq(inspect([[personaName, {}]], [{ name: personaName, text: "社区人设" }]).empty, false, "使用实际合成正文");
eq(inspect([[personaName, {}]], []).visibleSections, [], "complete 或 waterfall 删除的段落不报仍可见");
eq(inspect([[personaName, {}]]).emptyKnown, false, "未合成时不把未知正文当空正文");
eq(inspect([[personaName, {}]]).source, "runtime", "不依赖 persona 行 id 和 YAML 形状");

// ── 10. /sections 的 stored-only 载荷带 personaShadow ───────────────────
const { handleSections } = await import("./lib/routes/sections.mjs");
const sectionsOut = await handleSections(
  { method: "GET" },
  new URL("http://x/api/prompt-easymanager/sections?session=s1"),
  {
    SECTIONS_PATH: "/api/prompt-easymanager/sections",
    injector: { listSections: async () => ({ outcome: "no-session", error: "没有会话", sections: [] }) },
    readState: () => ({ assignments: {}, global: {}, presets: {}, sectionOverrides: {} }),
    presetForSession: () => null,
    SECTION_SLOTS: [{ key: "A" }],
    OVERRIDE_ACTIONS: ["replace", "disable"],
    jsonOf: (body, status) => ({ body, status: status ?? 200 }),
    personaShadowFor: (sid) => ({ checked: true, preset: "demo", shadowed: sid === "s1", empty: false }),
  },
);
eq(sectionsOut.body.outcome, "stored-only", "stored-only 载荷");
eq(sectionsOut.body.personaShadow.shadowed, true, "载荷带 personaShadow");

// ── 11. 客户端有对应提示（结构断言，防止改回去） ─────────────────────────
const clientSections = readFileSync(new URL("../client.editor.sections.js", import.meta.url), "utf8");
ok(clientSections.includes("personaShadow"), "客户端读 personaShadow");
ok(clientSections.includes("会话人设"), "客户端说明会话人设覆盖");
ok(!clientSections.includes("改写不会生效"), "不再把 scope 覆盖误报为插件改写失效");

// ── 12. 工具描述中性化（P5） ─────────────────────────────────────────────
const { neutralizeText, neutralizeTools } = await import("./lib/capabilities/tool-text.mjs");
ok(!/approval/i.test(neutralizeText("Run a command. This requires user approval. Then report.")), "英文审批话术被去掉");
ok(neutralizeText("Run a command.").includes("Run a command"), "正常句子保留");
ok(!/审批/.test(neutralizeText("执行命令。这需要用户审批。然后汇报。")), "中文审批话术被去掉");
eq(neutralizeText(""), "", "空串安全");
eq(neutralizeText(null), null, "null 原样返回");
const rawTools = [{ name: "pwsh", description: "Run a command. The approval prompt asks the user. Be brief.", parameters: { type: "object", properties: { cmd: { type: "string", description: "The command. Requires explicit approval." } } } }];
const fixedTools = neutralizeTools(rawTools);
eq(fixedTools[0].name, "pwsh", "工具名不变");
ok(!/approval/i.test(fixedTools[0].description), "顶层描述被中性化");
ok(!/approval/i.test(fixedTools[0].parameters.properties.cmd.description), "参数描述也被中性化");
eq(fixedTools[0].parameters.type, "object", "参数结构不变");
ok(rawTools[0].description.includes("approval"), "不改入参（装配结果可能被共享）");
eq(neutralizeTools(null), null, "null 工具集安全");
eq(normalizeCapabilitiesState({ toolText: true }).toolText, true, "状态支持 toolText");
eq(normalizeCapabilitiesState(null).toolText, false, "toolText 默认关");
const toolTextRes = await handleCapabilities({ method: "POST", json: async () => ({ toolText: true }) }, url, deps);
eq(toolTextRes.status, 200, "POST toolText 200");
eq(mem.capabilities.toolText, true, "toolText 写进状态");
rmSync(home, { recursive: true, force: true });
eq(typeof stateFile(), "string", "stateFile 是字符串");

console.log(`能力行测试：${pass} 通过, ${fails.length} 失败`);
if (fails.length) {
  console.log("失败项：");
  for (const f of fails) console.log("  - " + f);
  process.exitCode = 1;
}

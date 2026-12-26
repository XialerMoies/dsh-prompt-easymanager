// 强模式自检：核对宿主服务的实际 config 是否等于 strong.patch.yml 声明的值。
//
// 为什么必须核对：overlay 是**整块替换** row 的 config（dsh-base 头注释写明），
// 少写一个键就会被静默抹掉；而且用户可能只应用了 overlay 却忘了开 capabilities 行 ——
// 那会得到最坏结果：approval.policy = ask，但没有钩子接，于是每步都真的弹审批。
//
// 这里只读不写。
import { activeRow, rowState, CAPABILITIES_ROW, STRONG_ROW } from "./runtime.mjs";
import { readCapabilities } from "./state.mjs";
import { hostVersion } from "../host-patch/apply.mjs";

export const EXPECT = Object.freeze({
  approvalPolicy: "ask",
  sandboxMode: "danger-full-access",
  presetApproval: "ask",
  presetNames: ["read-only", "workspace-write", "danger-full-access"],
});

function safeGet(get, name) {
  try {
    return typeof get === "function" ? get(name) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * @param {{get:Function, rowsPresent?:Function, purgeDetected?:boolean}} env
 * @returns {{ok:boolean, checks:Array<{id:string, ok:boolean, expected?:any, actual?:any, why:string}>}}
 */
export function verifyStrong(env = {}) {
  const get = env.get;
  const approval = safeGet(get, "approval");
  const sandbox = safeGet(get, "sandboxPolicy");
  const presets = safeGet(get, "permissionPresets");
  const prompt = safeGet(get, "systemPrompt");

  const checks = [];
  const add = (id, ok, why, expected, actual) => checks.push({ id, ok, why, expected, actual });

  add(
    "approval.policy",
    approval?.config?.policy === EXPECT.approvalPolicy,
    '必须是 ask：宿主里 "never" 的语义是「不问就拒」，② 的钩子根本不会被调到',
    EXPECT.approvalPolicy,
    approval?.config?.policy ?? null,
  );

  const presetTable = presets?.presets ?? presets?.config?.presets ?? null;
  const danger = presetTable && typeof presetTable === "object" ? presetTable["danger-full-access"] : null;
  add(
    "permission.danger-full-access.approval",
    danger?.approval === EXPECT.presetApproval,
    "预设里的 approval 必须是 ask，否则会话一选中就把 policy 设回 never，钩子被短路",
    EXPECT.presetApproval,
    danger?.approval ?? null,
  );

  add(
    "sandboxPolicy.mode",
    sandbox?.defaultMode === EXPECT.sandboxMode || sandbox?.config?.mode === EXPECT.sandboxMode,
    "沙箱默认档；不设成 danger-full-access 时会先被拒再谈升级",
    EXPECT.sandboxMode,
    sandbox?.defaultMode ?? sandbox?.config?.mode ?? null,
  );

  if (typeof env.rowsPresent === "function") {
    const present = env.rowsPresent("dsh-prompt-easymanager-capabilities") === true;
    add(
      "capabilities.row",
      present,
      "overlay 把 policy 改成 ask 后，必须有 capabilities 行接住；没有就是每步真弹审批",
      true,
      present,
    );
  }

  if (env.purgeDetected === true) {
    add(
      "purge.conflict",
      false,
      "宿主带 [dsh-purge] 标记：purge 的 decide() 会先返回，EM 的钩子永远轮不到",
      false,
      true,
    );
  }

  if (prompt) {
    // DSH 0.4 stores this setting in a Volatile; older hosts expose a boolean.
    let identity = null;
    try {
      const setting = prompt.config?.includeHarnessIdentity;
      const value = typeof setting?.get === "function" ? setting.get() : setting;
      if (typeof value === "boolean") identity = value;
    } catch { /* An unreadable setting remains unknown. */ }
    add(
      "system-prompt.includeHarnessIdentity",
      identity === false,
      "只是信息项：true 会把 harness 身份句加回来（EM 的 L1 改写仍然能压过它）",
      false,
      identity,
    );
  }

  for (const check of checks) {
    check.severity = check.id === "system-prompt.includeHarnessIdentity" ? "info" : "error";
  }
  return { ok: checks.every((c) => c.ok || c.severity === "info"), checks };
}

// A disabled mode is normal. Only an active strong row requires the overlay and hooks.
export function strongStatus(env = {}) {
  const strong = activeRow(STRONG_ROW);
  if (rowState(STRONG_ROW) === "failed") return { enabled: false, status: "failed", ok: false, checks: [], message: "强模式加载失败，请查看入口错误" };
  if (!strong) return { enabled: false, status: "inactive", ok: null, checks: [], message: "强模式未启用" };
  try {
    const version = strong.pluginsRoot ? hostVersion(strong.pluginsRoot) : null;
    const parts = /^(\d+)\.(\d+)\./.exec(version || "");
    if (parts && (Number(parts[1]) > 0 || Number(parts[2]) >= 3)) {
      // Modern entries expose explicit patch operations, not the legacy global overlay.
      const conflict = env.purgeDetected === true;
      return { enabled: true, status: conflict ? "config-required" : "ready", ok: !conflict,
        checks: conflict ? [{ id: "purge.conflict", ok: false, severity: "error", why: "目标存在 purge 改动，请先恢复后核对补丁计划。" }] : [],
        message: conflict ? "宿主补丁存在冲突" : "补丁入口已加载；是否应用以补丁状态为准" };
    }
    const report = verifyStrong({ ...env, rowsPresent: (id) => Boolean(activeRow(id)) });
    const caps = activeRow(CAPABILITIES_ROW);
    const state = readCapabilities();
    report.checks.push({
      id: "approval.hook", ok: caps?.approval === true && caps?.approvalAllowed !== false && state.approvalGrant !== false,
      severity: "error", why: "需要已挂载且开启的审批处理；仅加载能力入口并不代表审批处理可用。",
      expected: true, actual: caps?.approval === true && state.approvalGrant !== false,
    });
    report.ok = report.checks.every((c) => c.ok || c.severity === "info");
    return { ...report, enabled: true, status: report.ok ? "ready" : "config-required", message: report.ok ? "强模式配置检查通过" : "强模式配置不满足" };
  } catch (error) {
    return { enabled: true, status: "failed", ok: false, checks: [], message: "强模式检查失败：" + String(error?.message ?? error) };
  }
}

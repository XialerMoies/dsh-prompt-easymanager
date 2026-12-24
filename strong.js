// strong 行入口（默认 disabled）—— 强模式的开关位与自检点。
//
// 加载本身不写宿主；本入口独占显式补丁操作，关闭后撤销执行能力。
// L3 是独立 overlay，L4 要显式 plan → apply → revert。这一行的职责是：
//   1. 落一次在位足迹（心跳 rows 才知道它在）；
//   2. 核对宿主实际 config 是否等于声明值 —— 少了这个，overlay 少写一个键
//      或者忘了开 capabilities 行，用户只会看到"怎么每步都在弹审批"。

import { writePresence } from "./scripts/lib/capabilities/presence.mjs";
import { strongStatus } from "./scripts/lib/capabilities/strong-verify.mjs";
import { activeRow, activateRow, failRow, STRONG_ROW } from "./scripts/lib/capabilities/runtime.mjs";
import { probeHost } from "./scripts/lib/capabilities/approval-grant.mjs";
import { planHost, applyHostPatch, revertHostPatch } from "./scripts/lib/host-patch/engine.mjs";
import { resolvePluginsRoot } from "./scripts/lib/host-patch/apply.mjs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const name = "dsh-prompt-easymanager/strong";

const ROW_ID = "dsh-prompt-easymanager-strong";

/** 最近一次显式操作的状态。 */
export const state = {
  mountedAt: null,
  applied: 0,
  reverted: 0,
  lastBackup: null,
  lastVerify: null,
};

/**
 * @param {object} ctx
 * @param {{dryRun?:boolean, pluginsRoot?:string}} [config]
 */
export function apply(ctx, config = {}) {
  state.mountedAt = new Date().toISOString();
  if (config?.dryRun === true) return;

  try {
    const root = config?.pluginsRoot ?? resolvePluginsRoot(dirname(fileURLToPath(import.meta.url)));
    ctx.effect(() => activateRow(STRONG_ROW, {
      pluginsRoot: root,
      execute(action, body) {
        if (!activeRow(STRONG_ROW)) return { ok: false, reason: "强模式已关闭" };
        if (action !== "apply" && action !== "revert") return { ok: false, reason: "未知补丁操作" };
        const result = action === "apply" ? applyHostPatch(root, body.id) : revertHostPatch(root, body.id, body.backup);
        if (result.changed && result.backup) state.lastBackup = result.backup;
        if (result.applied) state.applied += 1;
        if (result.restored?.length) state.reverted += 1;
        return result;
      },
    }));

    const report = strongStatus({
      get: (service) => (typeof ctx.get === "function" ? ctx.get(service) : undefined),
      purgeDetected: probeHost(root).patched === true,
    });

    state.lastVerify = report;
    const failed = report.checks.filter((c) => !c.ok && c.severity !== "info");

    // L4 只做**规划**：启动阶段绝不写宿主。真正落盘要显式 POST /patch。
    let patchPlan = { tally: {}, purge: [] };
    try {
      patchPlan = planHost(root);
    } catch {
      patchPlan = { tally: {}, purge: [] };
    }
    state.lastPlan = patchPlan;

    writePresence(ROW_ID, {
      ok: report.ok,
      failed: failed.map((c) => c.id),
      patches: patchPlan.tally ?? {},
      purgeOccupied: (patchPlan.purge ?? []).length,
    });

    if (!report.ok) {
      try {
        const lines = failed.map((c) => `${c.id}: 期望 ${JSON.stringify(c.expected)}，实际 ${JSON.stringify(c.actual)}`);
        console.warn("[em-strong] 强模式自检未通过：\n  " + lines.join("\n  "));
      } catch {
        /* 日志失败不影响主流程 */
      }
    }
  } catch (error) {
    failRow(STRONG_ROW, error);
    throw error;
  }
}

// L4 补丁引擎（对外的唯一门面）：规划 / 应用 / 回滚 / 审计。
//
// 与 purge 的差异（有意为之）：
//   · **不自动执行**。加载插件、启动服务、心跳刷新都不会写宿主；
//     只有显式 apply（HTTP POST 或 CLI）才写。
//   · **互斥**：目标文件里出现 [dsh-purge] 就判 occupied，apply 直接拒绝 ——
//     两边同时改同一段代码，谁先谁后都说不清。
//   · **可回滚**：每次 apply 先备份到 $DSH_HOME 下，回滚按 backup 目录还原。

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { dshHome } from "../capabilities/state.mjs";
import {
  applyPatch,
  backupSize,
  hostVersion,
  planAll,
  planPatch,
  revertPatch,
  appendAudit,
} from "./apply.mjs";
import { PURGE_MARK, PATCHES, patchById, patchesForVersion } from "./patches.mjs";
import { BOOT_ID, backupOperations, prepareRevert, inside } from "./recovery.mjs";

export function backupRoot() {
  return join(dshHome(), "dsh-prompt-easymanager", "backups");
}

export function auditFile() {
  return join(dshHome(), "dsh-prompt-easymanager", "audit.jsonl");
}

/** 目标文件里有没有 purge 的足迹。 */
export function purgeInTargets(pluginsRoot, patches = PATCHES) {
  const hits = [];
  for (const patch of patches) {
    for (const target of patch.targets ?? []) {
      const file = join(pluginsRoot, target.pkg, ...target.rel);
      try {
        if (!existsSync(file)) continue;
        if (readFileSync(file, "utf8").includes(PURGE_MARK)) hits.push({ id: patch.id, file });
      } catch {
        /* 读不到就不算命中，plan 那边会报 missing */
      }
    }
  }
  return hits;
}

/**
 * 只读规划：给面板看。
 * @returns {{ok:boolean, hostVersion:string|null, purge:Array, patches:Array, tally:object, backupBytes:number}}
 */
export function planHost(pluginsRoot, patches = null) {
  if (!pluginsRoot) {
    return { ok: false, reason: "未定位宿主目录", hostVersion: null, purge: [], patches: [], tally: {}, backupBytes: 0 };
  }
  patches ??= patchesForVersion(hostVersion(pluginsRoot));
  const purge = purgeInTargets(pluginsRoot, patches);
  const { plans, tally } = planAll(patches, pluginsRoot);
  const patched = plans.map((plan) => {
    const occupied = purge.some((hit) => hit.id === plan.id);
    return occupied ? { ...plan, status: "occupied", reason: "目标文件已含 [dsh-purge] 足迹，拒绝重复改造" } : plan;
  });
  const operations = operationStatus(pluginsRoot);
  return {
    ok: true,
    hostVersion: hostVersion(pluginsRoot),
    purge,
    patches: patched,
    tally: patched.reduce((acc, p) => {
      acc[p.status] = (acc[p.status] ?? 0) + 1;
      return acc;
    }, {}),
    backupBytes: backupSize(backupRoot()),
    ...operations,
  };
}

/**
 * 应用一条补丁。绝不自动调用；调用方必须是显式的用户动作。
 */
export function applyHostPatch(pluginsRoot, id) {
  const patch = patchById(id);
  if (!patch) return { ok: false, reason: `没有这条补丁：${id}` };
  if (!pluginsRoot) return { ok: false, reason: "未定位宿主目录" };

  const purge = purgeInTargets(pluginsRoot, [patch]);
  if (purge.length > 0) {
    appendAudit(auditFile(), { event: "apply-refused", id: patch.id, reason: "purge-occupied", hostRoot: resolve(pluginsRoot), bootId: BOOT_ID, changed: false, action: "apply", outcome: "refused" });
    return { ok: false, reason: "目标文件已被 dsh-purge 改造，拒绝重复写入（先回滚 purge）", purge };
  }

  const plan = planPatch(patch, pluginsRoot);
  if (plan.status === "applied") {
    return { ok: true, applied: false, reason: "已应用", plan };
  }
  if (plan.status !== "pending") {
    appendAudit(auditFile(), { event: "apply-refused", id: patch.id, reason: plan.status, hostRoot: resolve(pluginsRoot), bootId: BOOT_ID, changed: false, action: "apply", outcome: "refused" });
    return { ok: false, reason: plan.reason || `状态 ${plan.status}，不能写入（先 diagnose）`, plan };
  }

  let result;
  try { result = applyPatch(patch, { pluginsRoot, backupRoot: backupRoot() }); }
  catch (error) { result = { applied: false, changed: false, outcome: "failed", reason: error.message }; }
  const audited = appendAudit(auditFile(), {
    event: result.applied ? "apply" : "apply-failed",
    id: patch.id,
    hostVersion: hostVersion(pluginsRoot),
    hostRoot: resolve(pluginsRoot), bootId: BOOT_ID, changed: result.changed === true,
    outcome: result.outcome, action: "apply",
    backup: result.backup,
    targets: (result.targets ?? []).map((t) => ({ rel: t.rel, action: t.action })),
    reason: result.reason ?? null,
  });
  return {
    ok: result.applied,
    applied: result.applied,
    backup: result.backup,
    reason: result.reason ?? null,
    // 宿主模块已经在内存里，写盘不等于生效 —— 必须整进程重开。
    changed: result.changed === true,
    outcome: result.outcome,
    targets: result.targets ?? [],
    warning: audited ? null : "审计记录写入失败，请保留本次备份路径",
    restartRequired: result.changed === true,
  };
}

/** 用某个备份目录回滚。 */
export function revertHostPatch(pluginsRoot, id, backup) {
  const patch = patchById(id);
  if (!patch) return { ok: false, reason: `没有这条补丁：${id}` };
  if (!pluginsRoot) return { ok: false, reason: "未定位宿主目录" };
  if (typeof backup !== "string" || !backup || !existsSync(backup)) return { ok: false, outcome: "refused", restored: [], reason: "备份目录不存在" };

  const result = revertPatch(patch, { pluginsRoot, backup, backupRoot: backupRoot() });
  const audited = appendAudit(auditFile(), {
    event: result.ok ? "revert" : "revert-failed",
    id: patch.id,
    backup,
    restored: result.restored,
    hostRoot: resolve(pluginsRoot), hostVersion: hostVersion(pluginsRoot), bootId: BOOT_ID,
    changed: result.changed === true, outcome: result.outcome, action: "revert", failed: result.failed,
    reason: result.reason ?? null,
  });
  return {
    ok: result.ok === true,
    outcome: result.outcome,
    changed: result.changed === true,
    failed: result.failed ?? [],
    unchanged: result.unchanged ?? [],
    restored: result.restored,
    reason: result.reason ?? null,
    restartRequired: result.restored.length > 0,
    warning: result.warning || (audited ? null : "审计记录写入失败，请保留本次备份路径"),
  };
}

// Disk state and process restart are separate facts; a restart never substitutes for self-checks.
export function operationStatus(pluginsRoot) {
  let entries = [];
  try { entries = readFileSync(auditFile(), "utf8").trim().split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }); } catch {}
  const recent = [...backupOperations(backupRoot(), pluginsRoot, PATCHES), ...entries.filter((e) => e.hostRoot === resolve(pluginsRoot))].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const last = recent.at(-1);
  const changed = recent.findLast((e) => e.changed);
  return {
    lastOperation: last ? { action: last.action, outcome: last.outcome, at: last.at, reason: last.reason, backup: last.backup } : null,
    restartRequired: Boolean(changed && changed.bootId === BOOT_ID),
    runtimeState: changed ? changed.bootId === BOOT_ID ? "restart-required" : "restart-observed" : "unchanged",
  };
}

/** 现有备份目录（新的在前）。 */
export function listBackups() {
  const root = backupRoot();
  try {
    return readdirSync(root)
      .filter((name) => {
        try {
          return existsSync(join(root, name));
        } catch {
          return false;
        }
      })
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

// Read-only preflight; restoration repeats all checks immediately before writing.
export function recoveryPlans(pluginsRoot) {
  if (!pluginsRoot) return [];
  return listBackups().slice(0, 10).map((name) => {
    let id = null;
    try {
      const backup = inside(backupRoot(), join(backupRoot(), name));
      id = JSON.parse(readFileSync(inside(backup, join(backup, "manifest.json")), "utf8")).patchId;
      const patch = patchById(id);
      if (!patch) throw new Error("无法识别备份补丁");
      const result = prepareRevert(patch, { pluginsRoot, backup, backupRoot: backupRoot(), hostVersion: hostVersion(pluginsRoot) });
      return { id, name, backup, at: result.manifest.createdAt, status: result.files.some(row => row.needsRestore) ? "ready" : "restored" };
    } catch (error) { return { id, name, status: "blocked", reason: error.message }; }
  });
}

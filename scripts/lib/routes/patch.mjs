// /api/prompt-easymanager/patch —— L4 宿主补丁的规划 / 应用 / 回滚。
//
// 三条硬规则：
//   1. GET 永远只读；写盘必须 POST 且带 action；
//   2. 写盘后一律 restartRequired: true —— 宿主模块已经在内存里，写盘不等于生效；
//   3. 与 dsh-purge 互斥：目标文件带 [dsh-purge] 足迹时，apply 由引擎直接拒绝。

import { listBackups, planHost, recoveryPlans } from "../host-patch/engine.mjs";

function summarize(plan) {
  return {
    hostVersion: plan.hostVersion ?? null,
    purge: (plan.purge ?? []).map((hit) => hit.id),
    tally: plan.tally ?? {},
    backupBytes: plan.backupBytes ?? 0,
    lastOperation: plan.lastOperation ?? null,
    restartRequired: plan.restartRequired === true,
    runtimeState: plan.runtimeState ?? "unknown",
    patches: (plan.patches ?? []).map((patch) => ({
      id: patch.id,
      name: patch.name,
      status: patch.status,
      reason: patch.reason ?? null,
      targets: (patch.targets ?? []).map((t) => ({ pkg: t.pkg, rel: t.rel, status: t.status })),
    })),
  };
}

/**
 * @param {Request} request
 * @param {URL} url
 * @param {object} deps
 * @returns {Promise<Response|null>}
 */
export async function handlePatch(request, url, deps) {
  const { PATCH_PATH, jsonOf, diag, pluginsRoot } = deps;
  if (url.pathname !== PATCH_PATH) return null;

  if (request.method === "GET") {
    const root = deps.strongRuntime?.()?.pluginsRoot ?? pluginsRoot;
    const plan = planHost(root);
    return jsonOf({ ok: plan.ok !== false, reason: plan.reason ?? null, ...summarize(plan), writable: Boolean(deps.strongRuntime?.()), backups: listBackups().slice(0, 10), recoveries: recoveryPlans(root) });
  }

  if (request.method !== "POST") return jsonOf({ ok: false, error: "仅支持 GET 和 POST" }, 405);
  const origin = request.headers?.get?.("origin");
  let sameOrigin = !origin || origin === url.origin;
  if (origin && url.origin === "http://dsh.internal") {
    try { const parsed = new URL(origin); sameOrigin = ["http:", "https:"].includes(parsed.protocol) && parsed.origin === origin && parsed.host === request.headers?.get?.("host"); }
    catch { sameOrigin = false; }
  }
  if (!sameOrigin || request.headers?.get?.("sec-fetch-site") === "cross-site") return jsonOf({ ok: false, error: "不能从其他站点修改宿主文件" }, 403);
  const strong = deps.strongRuntime?.();
  if (typeof strong?.execute !== "function") {
    return jsonOf({ ok: false, error: "强模式未加载，不能修改或回滚宿主文件。请先显式启用强模式入口。", outcome: "strong-disabled" }, 403);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    if (diag) diag.lastPost = "bad-json";
    return jsonOf({ ok: false, error: "请求体不是合法 JSON" }, 400);
  }

  const action = body?.action;
  if (action === "apply") {
    const result = strong.execute("apply", body);
    if (diag) diag.lastPost = result.ok ? "patch-apply" : "patch-apply-refused";
    return jsonOf(
      {
        ok: result.ok,
        action,
        id: body?.id ?? null,
        backup: result.backup ?? null,
        reason: result.reason ?? null,
        restartRequired: result.restartRequired === true,
        changed: result.changed === true,
        outcome: result.outcome ?? (result.ok ? "applied" : "refused"),
        targets: result.targets ?? [], warning: result.warning ?? null,
        note: result.restartRequired ? "宿主文件已经变化，请重启 DSH 后核对自检结果。" : undefined,
      },
      result.ok ? 200 : 409,
    );
  }

  if (action === "revert") {
    const result = strong.execute("revert", body);
    if (diag) diag.lastPost = result.ok ? "patch-revert" : "patch-revert-failed";
    return jsonOf(
      {
        ok: result.ok,
        action,
        id: body?.id ?? null,
        restored: result.restored ?? [],
        reason: result.reason ?? null,
        restartRequired: result.restartRequired === true,
        changed: result.changed === true,
        outcome: result.outcome ?? (result.ok ? "reverted" : "refused"),
        failed: result.failed ?? [], unchanged: result.unchanged ?? [], warning: result.warning ?? null,
      },
      result.ok ? 200 : 409,
    );
  }

  return jsonOf({ ok: false, error: "action 必须是 apply 或 revert" }, 400);
}

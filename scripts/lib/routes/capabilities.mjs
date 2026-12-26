// Capability data and profile entry changes have separate write paths and outcomes.
import { createHash } from "node:crypto";
import { normalizeCapabilitiesState } from "../capabilities/state.mjs";
import { entryManagement, changeEntry, ownerOf } from "../capabilities/entry-management.mjs";
import { promptHostFeatures } from "../host-api.mjs";
import { inspectSessionSystemUpdate } from "../system-prompt-update.mjs";
import { capabilityInventory } from "../capabilities/inventory.mjs";
import { CAPABILITY_PROFILES, profileById, profileState } from "../capabilities/profiles.mjs";
import { inspectGuard } from "../guard/diagnostics.mjs";
import { activeRow, CAPABILITIES_ROW } from "../capabilities/runtime.mjs";
const revisionOf = (data) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const mutations = new WeakSet();
const NOTES = ["数据开关在下一次装配或判断时生效；未加载的入口不会因为保存数据而开启。", "入口配置由 DSH 原生插件管理服务保存并应用，可能需要重启。", "context 目前只管理 approval:policy，不回写已有历史。"];

export async function handleCapabilities(request, url, deps) {
  if (url.pathname !== deps.CAPABILITIES_PATH) return null;
  const owner = ownerOf(deps.ctx) ?? deps;
  if (request.method !== "POST") return handleRequest(request, url, deps);
  if (mutations.has(owner)) return deps.jsonOf({ ok: false, error: "另一个能力操作尚未完成，请稍后刷新再试" }, 409);
  mutations.add(owner);
  try { return await handleRequest(request, url, deps); }
  finally { mutations.delete(owner); }
}

async function handleRequest(request, url, deps) {
  const { CAPABILITIES_PATH, readState, writeState, jsonOf, diag, rows, bootAt, ctx, injector } = deps;
  if (url.pathname !== CAPABILITIES_PATH) return null;
  const snapshot = async () => {
    const data = normalizeCapabilitiesState(readState().capabilities);
    const management = await entryManagement(ctx);
    const runtimeRows = typeof rows === "function" ? rows() : [];
    const sessionId = url.searchParams.get("session") || "";
    const agent = sessionId ? deps.findAgentFor?.(sessionId) : null;
    const promptUpdate = await inspectSessionSystemUpdate(agent);
    const sessions = [];
    const seen = new Set();
    for (const item of injector?.explain?.() ?? []) {
      if (!item.agentLive || !item.sessionId || seen.has(item.sessionId)) continue;
      seen.add(item.sessionId);
      let name = "新会话";
      try {
        const session = ctx?.get?.("sessions")?.get?.(item.sessionId);
        name = ctx?.get?.("sessionTitle")?.get?.(session)?.title || name;
      } catch { /* A closed session must not prevent listing the others. */ }
      sessions.push({ id: item.sessionId, name });
    }
    let guardDiagnostics = { status: "unverified", reason: "选择会话后查看续跑记录。" };
    if (sessionId) {
      guardDiagnostics = !agent ? { status: "unavailable", reason: "未找到这个会话，请先在 DSH 中打开它。" }
        : !activeRow(CAPABILITIES_ROW) ? { status: "disabled", reason: "行为增强入口未加载。" }
          : inspectGuard(agent);
    }
    return { ok: true, capabilities: data, settingsRevision: revisionOf(data),
      inventory: capabilityInventory({ systemPrompt: ctx?.get?.("systemPrompt"), version: deps.dshVersion?.() ?? null, rows: runtimeRows }),
      support: promptHostFeatures(ctx?.get?.("systemPrompt")),
      systemPromptUpdate: promptUpdate,
      rows: runtimeRows, sessions, sessionId: sessionId || null,
      management,
      profileState: profileState(data, management, runtimeRows),
      guardDiagnostics,
      context: typeof injector?.inspectContexts === "function" ? await injector.inspectContexts(url.searchParams.get("session") || undefined) : { status: "unavailable", reason: "当前无法读取会话审批说明" },
      bootAt: bootAt ?? null, notes: NOTES,
      strong: typeof deps.strongReport === "function" ? deps.strongReport() : { enabled: false, status: "inactive", ok: null, checks: [], message: "强模式未启用" },
      profiles: CAPABILITY_PROFILES,
    };
  };
  if (request.method === "GET") return jsonOf(await snapshot());
  if (request.method !== "POST") return jsonOf({ ok: false, error: "仅支持 GET 和 POST" }, 405);
  const origin = request.headers?.get?.("origin");
  // DSH's HTTP bridge uses dsh.internal as the fetch URL and preserves the real Host.
  let sameOrigin = !origin || origin === url.origin;
  if (origin && url.origin === "http://dsh.internal") {
    try {
      const parsed = new URL(origin);
      sameOrigin = ["http:", "https:"].includes(parsed.protocol) && parsed.origin === origin && parsed.host === request.headers?.get?.("host");
    } catch { sameOrigin = false; }
  }
  if (!sameOrigin || request.headers?.get?.("sec-fetch-site") === "cross-site") return jsonOf({ ok: false, error: "不能从其他站点修改 DSH 能力配置" }, 403);
  let body;
  try { body = await request.json(); } catch {
    if (diag) diag.lastPost = "bad-json";
    return jsonOf({ ok: false, error: "请求体不是合法 JSON" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return jsonOf({ ok: false, error: "请求体必须是对象" }, 400);
  if (body.action === "entry") {
    if (Object.keys(body).some(key => !["action", "id", "enabled"].includes(key))) return jsonOf({ ok: false, error: "入口操作不能同时修改数据开关" }, 400);
    const result = await changeEntry(ctx, body.id, body.enabled);
    if (diag) diag.lastPost = "entry:" + body.id;
    return jsonOf({ ...await snapshot(), ...result }, result.status);
  }
  if (body.action === "profile") {
    if (Object.keys(body).some((key) => !["action", "profile", "revision"].includes(key))) return jsonOf({ ok: false, error: "能力方案操作不能带其他设置" }, 400);
    const profile = profileById(body.profile);
    if (!profile) return jsonOf({ ok: false, error: "没有这个能力方案" }, 400);
    const current = normalizeCapabilitiesState(readState().capabilities);
    if (body.revision !== revisionOf(current)) return jsonOf({ ...await snapshot(), ok: false, outcome: "stale-settings", error: "设置已变化，请刷新并重新预览方案" }, 409);
    try {
      const saved = writeState({ capabilities: normalizeCapabilitiesState({ ...current, ...profile.settings }) }, { strict: true });
      if (saved?.ok === false) throw new Error(saved.error || "写入能力方案失败");
    } catch (error) {
      return jsonOf({ ok: false, error: "能力方案未保存：" + String(error?.message ?? error) }, 500);
    }
    const operations = [];
    const entryTargets = [
      ["dsh-prompt-easymanager-capabilities", profile.entries.capabilities],
      ["dsh-prompt-easymanager-strong", profile.entries.strong],
    ];
    for (const [id, enabled] of entryTargets) {
      const management = await entryManagement(ctx);
      const row = management.find((item) => item.id === id);
      if (!row || !row.editable) {
        operations.push({ id, enabled, application: "unavailable", error: row?.reason || "入口不可编辑" });
        continue;
      }
      const runtime = (typeof rows === "function" ? rows() : []).find((item) => item.id === id);
      if (row.configuredEnabled === enabled && runtime?.present === enabled && !runtime?.configurationPending && runtime?.status !== "failed") {
        operations.push({ id, enabled, application: "unchanged", ok: true, error: null });
        continue;
      }
      const result = await changeEntry(ctx, id, enabled);
      operations.push({ id, enabled, application: result.operation?.application || "unknown", ok: result.ok, error: result.error || null });
    }
    const failed = operations.filter((item) => item.ok === false || item.application === "unavailable" || item.application === "failed");
    if (diag) diag.lastPost = "profile:" + profile.id;
    return jsonOf({ ...await snapshot(), ok: failed.length === 0, profile: profile.id, operations,
      outcome: failed.length ? "partial" : "saved",
      error: failed.length ? "运行参数已保存；入口未全部完成：" + failed.map((item) => item.id + "（" + (item.error || item.application) + "）").join("、") : undefined,
      note: failed.length ? "方案已部分保存，请按操作结果处理入口状态。" : "方案已保存，请核对加载状态。配套提示词需预览创建后自行应用；已有宿主补丁不会自动撤销。" }, failed.length ? 409 : 200);
  }
  if (body.action && body.action !== "settings") return jsonOf({ ok: false, error: "不支持的能力操作" }, 400);
  if (Object.keys(body).some(key => !["action", "revision", "guard", "approvalGrant", "toolText", "contextPolicy", "exemptSessions"].includes(key))) return jsonOf({ ok: false, error: "包含不支持的能力设置；context 仅支持按实际策略生成 approval:policy" }, 400);
  const current = normalizeCapabilitiesState(readState().capabilities);
  if (body.revision && body.revision !== revisionOf(current)) return jsonOf({ ...await snapshot(), ok: false, outcome: "stale-settings", error: "设置已被其他操作修改，已重新读取，请核对后再保存" }, 409);
  const next = { ...current };
  const support = promptHostFeatures(ctx?.get?.("systemPrompt"));
  for (const key of ["approvalGrant", "toolText", "contextPolicy"]) if (key in body) {
    if (typeof body[key] !== "boolean") return jsonOf({ ok: false, error: key + " 必须是布尔值" }, 400);
    if (body[key] === true && support[key]?.supported === false) return jsonOf({ ok: false, error: support[key].reason, support }, 409);
    next[key] = body[key];
  }
  if ("exemptSessions" in body) {
    if (!Array.isArray(body.exemptSessions) || body.exemptSessions.length > 512 || body.exemptSessions.some(id => typeof id !== "string" || id.length > 200)) return jsonOf({ ok: false, error: "会话豁免清单格式不正确" }, 400);
    next.exemptSessions = [...new Set(body.exemptSessions.map(id => id.trim()).filter(Boolean))];
  }
  if ("guard" in body) {
    if (body.guard === null) next.guard = null;
    else if (body.guard && typeof body.guard === "object" && !Array.isArray(body.guard)) {
      const value = Number(body.guard.retryMax);
      next.guard = { retryMax: Number.isFinite(value) ? Math.max(0, Math.min(5, Math.trunc(value))) : current.guard?.retryMax ?? 2 };
    } else return jsonOf({ ok: false, error: "guard 必须是对象或 null" }, 400);
  }
  try {
    const saved = writeState({ capabilities: normalizeCapabilitiesState(next) }, { strict: true });
    if (saved?.ok === false) throw new Error(saved.error || "写入失败");
  } catch (error) { return jsonOf({ ok: false, error: "设置未保存：" + String(error?.message ?? error) }, 500); }
  if (diag) diag.lastPost = "capabilities";
  return jsonOf({ ...await snapshot(), restartRequired: false, note: "数据设置已保存；已加载能力在下一次装配或判断时生效。入口启停请单独操作。" });
}

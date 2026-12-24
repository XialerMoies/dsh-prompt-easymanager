// Capability data and profile entry changes have separate write paths and outcomes.
import { createHash } from "node:crypto";
import { normalizeCapabilitiesState } from "../capabilities/state.mjs";
import { entryManagement, changeEntry } from "../capabilities/entry-management.mjs";
import { promptHostFeatures } from "../host-api.mjs";
import { describeSystemPromptUpdate } from "../system-prompt-update.mjs";
const revisionOf = (data) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const NOTES = ["数据开关在下一次装配或判断时生效；未加载的入口不会因为保存数据而开启。", "入口配置由 DSH 原生插件管理服务保存并应用，可能需要重启。", "context 目前只管理 approval:policy，不回写已有历史。"];

export async function handleCapabilities(request, url, deps) {
  const { CAPABILITIES_PATH, readState, writeState, jsonOf, diag, rows, bootAt, ctx, injector } = deps;
  if (url.pathname !== CAPABILITIES_PATH) return null;
  const snapshot = async () => {
    const data = normalizeCapabilitiesState(readState().capabilities);
    const promptUpdate = describeSystemPromptUpdate("unknown");
    return { ok: true, capabilities: data, settingsRevision: revisionOf(data),
      support: promptHostFeatures(ctx?.get?.("systemPrompt")),
      systemPromptUpdate: { mode: "unknown", ...promptUpdate, source: "当前连接的 provider/model 未向插件暴露能力声明" },
      rows: typeof rows === "function" ? rows() : [],
      management: await entryManagement(ctx),
      context: typeof injector?.inspectContexts === "function" ? await injector.inspectContexts(url.searchParams.get("session") || undefined) : { status: "unavailable", reason: "当前无法读取会话审批说明" },
      bootAt: bootAt ?? null, notes: NOTES,
      strong: typeof deps.strongReport === "function" ? deps.strongReport() : { enabled: false, status: "inactive", ok: null, checks: [], message: "强模式未启用" },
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
  if (body.action && body.action !== "settings") return jsonOf({ ok: false, error: "不支持的能力操作" }, 400);
  if (Object.keys(body).some(key => !["action", "revision", "guard", "approvalGrant", "toolText", "contextPolicy", "exemptSessions"].includes(key))) return jsonOf({ ok: false, error: "包含不支持的能力设置；context 仅支持按实际策略生成 approval:policy" }, 400);
  const current = normalizeCapabilitiesState(readState().capabilities);
  if (body.revision && body.revision !== revisionOf(current)) return jsonOf({ ...await snapshot(), ok: false, outcome: "stale-settings", error: "设置已被其他操作修改，已重新读取，请核对后再保存" }, 409);
  const next = { ...current };
  for (const key of ["approvalGrant", "toolText", "contextPolicy"]) if (key in body) {
    if (typeof body[key] !== "boolean") return jsonOf({ ok: false, error: key + " 必须是布尔值" }, 400);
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

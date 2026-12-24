// Delegate profile writes, locking and live reconciliation to DSH. Never edit the installed bundle.
import { activeRow, CAPABILITIES_ROW, STRONG_ROW } from "./runtime.mjs";
const definitions = [
  { id: CAPABILITIES_ROW, moduleName: "dsh-prompt-easymanager/capabilities" },
  { id: STRONG_ROW, moduleName: "dsh-prompt-easymanager/strong" },
];
const histories = new WeakMap();
const busy = new WeakSet();
export const ownerOf = (ctx) => {
  const rootKey = ctx?.constructor?.root;
  if (typeof rootKey === "symbol") return ctx[rootKey] ?? ctx;
  // Older Cordis exposes root directly; modern service proxies reject that lookup.
  try { return ctx?.root ?? ctx; } catch { return ctx; }
};
const messageOf = (error) => typeof error === "string" ? error : error?.message || error?.diagnostic || error?.code || "宿主未提供详细原因";

export async function entryManagement(ctx) {
  let manager;
  let inventory = [];
  let error = null;
  try {
    manager = ctx?.get?.("pluginManager");
    if (typeof manager?.listPlugins !== "function" || typeof manager?.setPluginEnabled !== "function") throw new Error("当前宿主未提供插件启停接口，请在 DSH 插件配置中操作");
    inventory = await manager.listPlugins();
    if (!Array.isArray(inventory)) throw new Error("宿主插件清单格式无法识别");
  } catch (e) { error = messageOf(e); }
  const history = histories.get(ownerOf(ctx));
  return definitions.map((definition) => {
    const matches = inventory.filter((item) => item.moduleName === definition.moduleName && item.patchId === definition.id);
    const row = matches.length === 1 ? matches[0] : null;
    const previous = history?.get(definition.id);
    const lastChange = previous ? { ...previous,
      superseded: typeof row?.enabled === "boolean" && row.enabled !== previous.enabled,
      runtimeMatches: typeof row?.enabled === "boolean" && row.enabled === previous.enabled && Boolean(activeRow(definition.id)) === previous.enabled } : null;
    return { id: definition.id, entryId: row?.entryId ?? null,
      configuredEnabled: typeof row?.enabled === "boolean" ? row.enabled : null,
      editable: !error && Boolean(row?.entryId) && !row.readOnlyReason,
      reason: error || (row?.readOnlyReason ? "宿主将此入口标记为只读：" + row.readOnlyReason : !row ? "宿主没有提供唯一可编辑的入口" : null),
      lastChange,
    };
  });
}

export async function changeEntry(ctx, id, enabled) {
  if (!definitions.some((row) => row.id === id) || typeof enabled !== "boolean") {
    return { ok: false, status: 400, error: "仅允许修改行为增强或强模式入口，enabled 必须是布尔值" };
  }
  const owner = ownerOf(ctx);
  if (!owner || !["object", "function"].includes(typeof owner)) return { ok: false, status: 409, error: "当前宿主未提供插件管理上下文" };
  if (busy.has(owner)) return { ok: false, status: 409, error: "另一个入口操作尚未完成，请刷新状态后再试" };
  busy.add(owner);
  try {
    const row = (await entryManagement(ctx)).find((item) => item.id === id);
    if (!row?.editable) return { ok: false, status: 409, error: row?.reason || "入口不可编辑" };
    const manager = ctx.get("pluginManager");
    let result;
    try { result = await manager.setPluginEnabled(row.entryId, enabled); }
    catch (error) { result = { application: "failed", changed: null, error: messageOf(error) }; }
    const application = result?.application;
    const known = ["applied", "restart-required", "overridden", "failed", "cancelled"].includes(application);
    const change = { enabled, application: known ? application : "unknown", changed: typeof result?.changed === "boolean" ? result.changed : null,
      at: new Date().toISOString(), error: result?.error ? messageOf(result.error) : !known ? "无法识别宿主返回的应用结果，请刷新后核对" : null,
      warnings: Array.isArray(result?.warnings) ? result.warnings.map(messageOf) : [],
    };
    if (!histories.has(owner)) histories.set(owner, new Map());
    histories.get(owner).set(id, change);
    return { ok: ["applied", "restart-required"].includes(change.application), status: ["applied", "restart-required"].includes(change.application) ? 200 : 409,
      operation: change, restartRequired: change.application === "restart-required",
      error: change.error || (change.application === "overridden" ? "配置已保存，但被优先级更高的配置覆盖" : change.application === "failed" ? "宿主保存或加载失败；请核对配置和日志" : null),
    };
  } finally { busy.delete(owner); }
}

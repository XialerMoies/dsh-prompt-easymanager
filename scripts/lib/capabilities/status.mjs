// Configuration, process activation and feature checks are independent observations.
import { readFileSync } from "node:fs";
import { runtimeRows, activeRow, CAPABILITIES_ROW, STRONG_ROW } from "./runtime.mjs";
import { promptHostFeatures } from "../host-api.mjs";

export function loaderConfiguration(ctx, definitions) {
  let entries;
  try {
    const loader = ctx.get?.("loader");
    if (typeof loader?.entries !== "function") throw new Error("宿主未提供插件配置树");
    entries = [...loader.entries()];
  } catch (error) {
    return { rows: {}, pending: false, reason: String(error?.message ?? error) };
  }
  const rows = {};
  const trees = new Set();
  for (const row of definitions) {
    const matches = entries.filter((e) => e.options?.name === row.name);
    if (matches.length !== 1) {
      rows[row.id] = { enabled: null, reason: matches.length ? "发现重复入口，无法唯一确认配置" : "当前配置树未找到入口" };
      continue;
    }
    const entry = matches[0];
    try {
      const disabled = entry.disabled;
      rows[row.id] = { source: "loaded-tree", enabled: typeof disabled === "boolean" ? !disabled : null,
        error: entry.fiber?.state === 3 ? "宿主报告插件加载失败，请查看 DSH 日志" :
          entry.fiber?.error ? String(entry.fiber.error?.message ?? entry.fiber.error) : null };
      if (row.id === CAPABILITIES_ROW) {
        const cfg = entry.options.config ?? {};
        const retry = cfg.retryMax ?? cfg.guardConfig?.retryMax ?? 2;
        rows[row.id].guardDefaults = {
          retryMax: typeof retry === "number" ? Math.max(0, Math.min(5, Number.isInteger(retry) ? retry : 2)) : null,
          enabled: cfg.guard !== false && cfg.guardConfig?.enabled !== false,
        };
      }
      let current = entry;
      const seen = new Set();
      while (current && !seen.has(current)) {
        seen.add(current);
        const tree = current.parent?.tree;
        if (tree) trees.add(tree);
        current = tree?.ctx?.fiber?.entry;
      }
    } catch (error) { rows[row.id] = { enabled: null, reason: String(error?.message ?? error) }; }
  }
  let pending = false;
  let reason = null;
  for (const tree of trees) {
    if (typeof tree.filename !== "string" || typeof tree.content !== "string") continue;
    try {
      if (readFileSync(tree.filename, "utf8") !== tree.content) pending = true;
    } catch { reason = "配置文件暂不可读，无法核对是否已同步"; }
  }
  return { rows, pending, reason };
}

export function capabilityRows({ definitions, ctx, history = [], host, state = {}, strong }) {
  const config = loaderConfiguration(ctx, definitions);
  const caps = activeRow(CAPABILITIES_ROW);
  const source = (name) => host?.files?.find((f) => f.name === name);
  const features = [];
  const add = (id, name, status, reason) => features.push({ id, name, status, reason });
  if (caps) {
    add("guard", "拒答续跑", caps.guard === false || state.guard?.retryMax === 0 ? "disabled" : "active",
      "按会话和续跑上限判断；已加载不等于每个会话都会触发");
    const approval = source("user-approval");
    const approvalEnabled = caps.approvalAllowed !== false && state.approvalGrant !== false;
    add("approval", "审批处理", !approvalEnabled ? "disabled" : approval?.approvalBypass ? "conflict" :
      approval?.status !== "unmarked" ? "unknown" : caps.approval === true ? "active" : "unavailable",
      !approvalEnabled ? "审批处理开关已关闭" : approval?.approvalBypass ? "purge 修改了审批决策；EM 监听已挂载，但不能据此认定 EM 生效" :
      approval?.status !== "unmarked" ? "宿主审批源码被修改或不可读，实际决策需单独验证" : caps.approval === true ? "审批监听已挂载；是否执行仍取决于当前会话审批策略" : "审批监听未挂载或宿主服务不可用");
  }
  const support = promptHostFeatures(ctx?.get?.("systemPrompt"));
  if (state.toolText === true) add("tool-text", "工具描述调整", !support.toolText.supported ? "unsupported" : caps ? "unknown" : "unavailable", support.toolText.reason ?? (!caps ? "行为增强入口未启用" : "已保存开启请求；是否实际调整以所选会话的审批策略和豁免检查为准"));
  if (state.contextPolicy === true) add("context-policy", "审批 context 说明", !support.contextPolicy.supported ? "unsupported" : caps ? "unknown" : "unavailable", support.contextPolicy.reason ?? (!caps ? "行为增强入口未启用" : "已保存开启请求；只在宿主审批实现可确认且本会话未豁免时按实际策略生成"));
  return runtimeRows(definitions, history).map((row) => {
    const configuration = config.rows[row.id] ?? { enabled: null, reason: config.reason };
    const rowFeatures = row.id === CAPABILITIES_ROW ? features : [];
    if (row.id === "dsh-prompt-easymanager") {
      const affected = ["system-prompt", "persona", "agent-loop"].filter((name) => ["modified", "unreadable"].includes(source(name)?.status));
      if (affected.length) rowFeatures.push({ id: "prompt-assembly", name: "提示词合成", status: "unknown", reason: "宿主 " + affected.join("、") + " 含修改标记或源码不可读；仍可编辑，合成顺序和覆盖效果需单独核对" });
    }
    if (row.id === STRONG_ROW) {
      const sandbox = source("sandbox");
      if (sandbox?.status === "modified") rowFeatures.push({ id: "sandbox", name: "沙箱补丁", status: sandbox.markers.includes("[dsh-purge]") ? "conflict" : "unknown", reason: "宿主沙箱源码已有修改；补丁能否应用或恢复以逐目标规划为准" });
    }
    const conflict = rowFeatures.some((f) => f.status === "conflict") || (row.id === STRONG_ROW && strong?.checks?.some((c) => c.id === "purge.conflict" && !c.ok));
    const displayStatus = row.status === "failed" || configuration.error ? "failed" :
      configuration.enabled === false && row.present ? "restart-required" :
      configuration.enabled === true && !row.present ? "restart-required" :
      !row.present ? configuration.enabled === false ? "disabled" : "unknown" :
      conflict ? "conflict" : row.id === STRONG_ROW && strong?.status === "config-required" ? "config-required" : "active";
    return { ...row, configuration, displayStatus, features: rowFeatures,
      error: row.error || configuration.error || null,
      configurationPending: config.pending,
      configurationNote: config.pending ? "配置文件有尚未被当前加载树读取的变更；等待重新加载或重启后核对，暂不推断新开关值" : config.reason,
    };
  });
}

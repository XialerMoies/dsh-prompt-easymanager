import { promptHostFeatures } from "../host-api.mjs";
import { MODERN_PATCH_VERSIONS } from "../host-patch/patches.mjs";

const CHECKS = {
  presets: ["scripts/host_integration_test.mjs", "scripts/prompt_selection_test.mjs"],
  framing: ["scripts/prompt_framing_test.mjs"],
  "session-update": ["scripts/system_prompt_update_test.mjs", "scripts/dsh_adapter_projection_test.mjs"],
  guard: ["scripts/guard_test.mjs", "scripts/capability_probe_test.mjs", "scripts/capability_lifecycle_test.mjs"],
  approval: ["scripts/capabilities_test.mjs", "scripts/capability_lifecycle_test.mjs"],
  "tool-text": ["scripts/host_api_test.mjs", "scripts/capability_management_test.mjs"],
  "context-policy": ["scripts/capabilities_test.mjs", "scripts/capability_lifecycle_test.mjs"],
  "host-patch": ["scripts/host_patch_test.mjs", "scripts/host_recovery_test.mjs"],
  "request-evidence": ["scripts/request_evidence_test.mjs", "scripts/dsh_adapter_projection_test.mjs"],
  "reply-evidence": ["scripts/request_evidence_test.mjs", "scripts/review_test.mjs"],
};

// Support, evidence and conflicts are separate: a loaded entry is not a passed test.
export function capabilityInventory({ systemPrompt, version = null, rows = [] } = {}) {
  const support = promptHostFeatures(systemPrompt);
  const features = rows.flatMap(row => row.features ?? []);
  const conflicts = ids => features.filter(feature => ids.includes(feature.id) && ["conflict", "unknown"].includes(feature.status))
    .map(feature => feature.reason);
  const assembly = typeof systemPrompt?.assemble === "function";
  const modernVerified = MODERN_PATCH_VERSIONS.includes(version);
  const evidenceVersion = version === "0.4.0-rc.1" ? "v0.5.3" : "v0.5.2";
  const baseline = version === "0.2.0-rc.2" || modernVerified;
  const coreOnly = ["0.4.0-rc.2", "0.4.1-alpha.1"].includes(version);
  const coreEvidence = coreOnly ? "Issue #2：官方完整依赖的核心固定响应套件通过；可选增强与宿主补丁未验证。" : null;
  const runtimeSupport = id => features.some(feature => feature.id === id && ["active", "disabled", "conflict"].includes(feature.status)) || baseline && assembly ? "supported" : "unknown";
  const row = (id, name, supported, boundary, evidence, conflictIds = []) => ({ id, name,
    support: supported, verification: evidence ? "recorded" : "unverified", evidence: evidence || "未有此宿主的单项运行记录",
    conflicts: conflicts(conflictIds), boundary,
    runtime: features.find(feature => feature.id === id)?.status ?? "not-loaded",
    verificationScope: evidence ? "fixed-response" : "unverified", checks: CHECKS[id] ?? [],
  });
  return { hostVersion: version, basis: "当前公开接口、加载状态和独立验收记录；不是模型效果评分", items: [
    row("presets", "提示词、改写与预设", assembly ? "supported" : "unknown", "保存与应用独立；完整提示词模式可能排除普通段落。", coreEvidence || (baseline ? evidenceVersion + "：此版本有核心固定响应运行记录；当前会话需另行核对。" : null), ["prompt-assembly"]),
    row("framing", "普通模式头尾", assembly ? "supported" : "unknown", "其他插件仍可在瀑布后重排；不保证占据绝对首尾。", coreEvidence || (baseline ? evidenceVersion + "：此版本完整增强基线含头尾排序；并存插件须单独验证。" : null), ["prompt-assembly"]),
    row("session-update", "已有会话提示词更新", support.incremental ? "supported" : assembly ? "supported" : "unknown", "新会话从首次请求使用；已有会话只影响下一次重新装配的请求，已发送请求和旧历史不会被改写。", coreEvidence || (baseline ? "当前版本有跨回合固定响应验收；不等于真实模型遵循。" : null), ["prompt-assembly"]),
    row("guard", "自动续跑", runtimeSupport("guard"), "入口已挂载不等于本轮触发；须核对原因、上限和提交结果。", baseline ? "基线运行记录和独立 guard 测试；模型效果未量化。" : null, ["guard"]),
    row("approval", "审批处理", runtimeSupport("approval"), "取决于会话策略、豁免和其他监听；不能从开关判断实际决策。", baseline ? "基线审批钩子测试；被其他插件改动时不能外推。" : null, ["approval"]),
    row("tool-text", "工具描述调整", support.toolText.supported ? "supported" : "legacy-only", support.toolText.reason || "受审批策略和会话豁免限制。", support.toolText.supported && version === "0.2.0-rc.2" ? "旧版装配路径有单项测试；新版会话覆盖会绕过工具限制。" : null, ["tool-text", "approval"]),
    row("context-policy", "审批上下文说明", support.contextPolicy.supported ? "supported" : "legacy-only", support.contextPolicy.reason || (support.incremental ? "动态补充 em:approval-policy，保留原生审批事实和旧历史。" : "只管理 approval:policy，不回写已提交历史。"), modernVerified ? "本机 DSH " + version + " 固定响应验收：请求收到补充说明、策略切换更新、关闭后不再追加。" : null, ["context-policy", "approval"]),
    row("host-patch", "沙箱权限升级补丁", baseline ? "supported" : "unknown", "需单独应用并重启；关闭入口不撤销补丁，恢复须核对备份和目标变化。", baseline ? "当前版本有独立补丁应用、行为与恢复验证；实际文件仍须通过锚点检查。" : null, ["sandbox"]),
    row("request-evidence", "实际调用观察", "supported", "只读 llm/stream 的适配器调用输入；不冒充适配器转换后的网络报文。未观察到则显示未观测。", modernVerified ? "本轮宿主单项固定响应验收：已有会话新增、修改和撤回；见 current-host-evidence.md。" : null),
    row("reply-evidence", "模型回复观察", modernVerified ? "supported" : "unknown", "回复来自同次调用输出；有回复不代表遵循，固定响应不代表真实模型效果。", modernVerified ? "本轮宿主单项验收核对同次固定文字回复；未验证真实模型效果。" : null),
  ] };
}

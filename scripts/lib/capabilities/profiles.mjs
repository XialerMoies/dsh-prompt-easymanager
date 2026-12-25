// 用户可理解的能力方案。方案只组合现有开关，不绕过入口权限、备份和冲突检查。
// 配套正文通过现有导入预览创建；选择方案不会替换用户的当前预设。

export const CAPABILITY_PROFILES = [
  {
    id: "native",
    name: "原生模式",
    description: "关闭 EM 的行为增强入口，保留提示词库和预设管理。",
    settings: { guard: null, approvalGrant: false, toolText: false, contextPolicy: false },
    entries: { capabilities: false, strong: false },
    templates: [],
    templateId: null,
  },
  {
    id: "work",
    name: "工作增强",
    description: "启用拒答续跑和审批处理；不写宿主源码，不自动应用强模式补丁。",
    settings: { guard: { retryMax: 2 }, approvalGrant: true, toolText: false, contextPolicy: false },
    entries: { capabilities: true, strong: false },
    templates: ["behavior"],
    templateId: "work-enhancement",
    templateName: "工作增强配套预设",
  },
  {
    id: "full",
    name: "工作增强＋补丁入口",
    description: "开启工作增强及旧版补丁入口；DSH 0.3 不支持旧补丁，其他能力也须逐项核对。",
    settings: { guard: { retryMax: 2 }, approvalGrant: true, toolText: false, contextPolicy: false },
    entries: { capabilities: true, strong: true },
    templates: ["behavior", "environment"],
    templateId: "full-enhancement",
    templateName: "工作增强与补丁入口配套预设",
  },
];

export function profileById(id) {
  return CAPABILITY_PROFILES.find((profile) => profile.id === id) ?? null;
}

export function profileState(capabilities, management = [], rows = []) {
  const current = capabilities ?? {};
  const entries = {
    capabilities: management.find((row) => row.id === "dsh-prompt-easymanager-capabilities"),
    strong: management.find((row) => row.id === "dsh-prompt-easymanager-strong"),
  };
  return CAPABILITY_PROFILES.map((profile) => {
    const settingsMatch = ["approvalGrant", "toolText", "contextPolicy"].every((key) => current[key] === profile.settings[key])
      && (profile.settings.guard?.retryMax ?? null) === (current.guard?.retryMax ?? null);
    const observations = ["capabilities", "strong"].map((key) => {
      const row = entries[key];
      const runtime = rows.find((item) => item.id === (key === "capabilities" ? "dsh-prompt-easymanager-capabilities" : "dsh-prompt-easymanager-strong"));
      const last = row?.lastChange;
      const enabled = typeof row?.configuredEnabled === "boolean" ? row.configuredEnabled
        : typeof runtime?.configuration?.enabled === "boolean" ? runtime.configuration.enabled
          : null;
      return {
        configured: enabled === profile.entries[key],
        loaded: typeof runtime?.present === "boolean" && runtime.present === profile.entries[key],
        conflict: profile.entries[key] && (runtime?.displayStatus === "conflict" || runtime?.features?.some((feature) => feature.status === "conflict")),
        failed: runtime?.status === "failed" || runtime?.configuration?.error || (last && !last.superseded && ["failed", "overridden", "unknown"].includes(last.application) && !last.runtimeMatches),
        pending: runtime?.configurationPending === true,
        unavailable: !row?.editable,
      };
    });
    const configured = settingsMatch && observations.every((entry) => entry.configured);
    const loaded = observations.every((entry) => entry.loaded);
    const status = !configured ? "inactive" : observations.some((entry) => entry.conflict) ? "conflict"
      : observations.some((entry) => entry.failed) ? "failed"
        : !loaded || observations.some((entry) => entry.pending) ? "restart-required" : "active";
    return { id: profile.id, configured, loaded, active: status === "active", status,
      editable: observations.every((entry) => !entry.unavailable) };
  });
}

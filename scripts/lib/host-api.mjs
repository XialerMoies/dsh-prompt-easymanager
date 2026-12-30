import { isTopLevelSession } from "./session-identity.mjs";

export function liveAgents(registry) {
  const agents = typeof registry?.list === "function" ? registry.list() : registry?.roots?.() ?? [];
  return Array.from(agents);
}

export function liveRootAgents(registry) {
  return liveAgents(registry).filter(isTopLevelSession);
}

// DSH 0.2 exposes definitions; 0.3 keeps an ordered stack of live registrations.
export function visibleSectionDefinitions(systemPrompt, scope) {
  const entries = systemPrompt.layers.merge(scope, (layer) => layer.sections);
  return [...entries.values()].map((entry) => Array.isArray(entry) ? entry.at(-1)?.definition : entry).filter(Boolean);
}

export function promptHostFeatures(systemPrompt) {
  const incremental = typeof systemPrompt?.refreshContext === "function" || typeof systemPrompt?.systemUpdates === "function";
  const legacy = typeof systemPrompt?.assemble === "function" && !incremental;
  const modernContext = incremental && typeof systemPrompt?.refreshContext === "function" && typeof systemPrompt?.context === "function" && typeof systemPrompt?.layers?.merge === "function";
  const unavailable = "未识别到支持此功能的宿主接口，保留宿主原文。";
  return {
    incremental,
    // DSH 0.3 can shadow an inherited tool in an Agent scope, but its own
    // registrations are exempt from inherited allow/deny restrictions. Using
    // that mechanism for description-only changes could expose a host-denied tool.
    toolText: { supported: legacy, reason: legacy ? null : "新版 DSH 的会话级工具覆盖会绕过继承的工具限制，不能安全地只改说明；保留宿主原文。", mode: legacy ? "assembly" : "unavailable" },
    contextPolicy: { supported: legacy || modernContext, reason: legacy || modernContext ? null : unavailable, mode: modernContext ? "supplement" : legacy ? "assembly" : "unavailable" },
  };
}

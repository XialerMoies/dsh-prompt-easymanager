import { isTopLevelSession } from "./session-identity.mjs";

export function liveRootAgents(registry) {
  const agents = typeof registry?.list === "function" ? registry.list() : registry?.roots?.() ?? [];
  return Array.from(agents).filter(isTopLevelSession);
}

// DSH 0.2 exposes definitions; 0.3 keeps an ordered stack of live registrations.
export function visibleSectionDefinitions(systemPrompt, scope) {
  const entries = systemPrompt.layers.merge(scope, (layer) => layer.sections);
  return [...entries.values()].map((entry) => Array.isArray(entry) ? entry.at(-1)?.definition : entry).filter(Boolean);
}

export function promptHostFeatures(systemPrompt) {
  const incremental = typeof systemPrompt?.systemUpdates === "function";
  return {
    incremental,
    toolText: { supported: !incremental, reason: incremental ? "当前 DSH 的工具声明由工具注册表提供，装配钩子不能修改工具描述；保留宿主原文。" : null },
    contextPolicy: { supported: !incremental, reason: incremental ? "当前 DSH 会在请求准入时刷新运行上下文，本版本暂不管理审批说明；保留宿主原文。" : null },
  };
}

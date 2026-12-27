import { SECTION_SLOTS } from "./section-slots.mjs";

const hostNames = new Set(SECTION_SLOTS.map(slot => slot.name).filter(name => name && !name.includes("${")));

// DSH's assembly API exposes names, not authenticated package ownership.
// A familiar name therefore identifies a namespace, never pristine official text.
export function sectionProvenance(section) {
  const name = typeof section?.name === "string" ? section.name : "";
  if (/^(?:dsh-purge(?:$|[:-])|dshpg-)/.test(name)) {
    return { kind: "plugin", label: "purge", basis: "namespace", detail: "按 purge 段名识别；正文可能已被其他插件修改。" };
  }
  if (/^(?:em:|dsh-prompt-easymanager[:/-])/.test(name)) {
    return { kind: "em", label: "EM", basis: "namespace", detail: "按 EM 段名识别。" };
  }
  if (hostNames.has(name)) {
    return { kind: "host", label: "DSH 段名", basis: "known-name", detail: "段名属于 DSH 已知段落；不证明正文未经插件修改。" };
  }
  return { kind: "unknown", label: "来源未确认", basis: "unknown", detail: "宿主未提供可核实的注册来源。" };
}

export function sectionPresence(name, found) {
  if (found?.sections?.some(section => section.name === name)) return { state: "present", scope: "current-session" };
  if (found?.registration?.outcome === "ok") {
    return { state: found.registration.names.includes(name) ? "not-composed" : "not-found", scope: "current-session" };
  }
  return { state: "unknown", scope: "current-session" };
}

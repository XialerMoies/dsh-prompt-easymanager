// Head/tail bodies remain ordinary library entries; presets own only their selection.
import { visibleSectionDefinitions } from "./host-api.mjs";
export const FRAMING_NAMES = ["em:head", "em:tail"];
export const isFraming = (prompt) => ["head", "tail"].includes(prompt?.position);

export function framingMode(systemPrompt, agent) {
  try {
    if (typeof systemPrompt?.layers?.merge !== "function") throw new Error("缺少模式检查接口");
    const definitions = visibleSectionDefinitions(systemPrompt, agent);
    if (definitions.some((section) => section.complete === true)) {
      return { supported: false, reason: "当前模式使用完整系统提示词，不支持额外头尾；正文仍可保存，切换到普通模式后可使用。" };
    }
    return { supported: true, reason: null };
  } catch {
    return { supported: null, reason: "暂时无法确认当前模式是否支持头尾；正文仍可保存，读取会话后再核对。" };
  }
}

export function applyFraming(assembly, prompts, mode, { registered = false } = {}) {
  if (!Array.isArray(assembly?.sections)) return;
  // Also handles another assemble consumer reusing a previous result. Never accumulate copies.
  assembly.sections = assembly.sections.filter((section) => !FRAMING_NAMES.includes(section?.name));
  const orders = assembly.sections.map((section) => section.order).filter(Number.isFinite);
  const headOrder = Math.min(0, ...orders) - 1;
  const tailOrder = Math.max(11000, ...orders) + 1;
  for (const position of ["head", "tail"]) {
    const text = mode.supported === true ? (prompts || []).filter((p) => p?.position === position && p.mode !== "none")
      .map((p) => p.text).filter((text) => typeof text === "string" && text.trim()).join("\n\n")
      : "";
    if (!text && !registered) continue;
    // Empty registered sources explicitly withdraw earlier instructions in incremental hosts.
    const section = { name: "em:" + position, text, order: position === "head" ? headOrder : tailOrder, interpolate: false };
    if (position === "head") assembly.sections.unshift(section);
    else assembly.sections.push(section);
  }
}

export function describeFraming(assembly, prompts, mode) {
  const sections = Array.isArray(assembly?.sections) ? assembly.sections : [];
  const order = sections.map((section) => section.name);
  const requested = Object.fromEntries(["head", "tail"].map((position) => [position,
    (prompts || []).filter((p) => p?.position === position && p.mode !== "none" && p.text?.trim()).map((p) => p.id),
  ]));
  const headIndex = order.indexOf("em:head"), tailIndex = order.indexOf("em:tail");
  const beforeHead = headIndex >= 0 ? order.slice(0, headIndex) : [];
  const afterTail = tailIndex >= 0 ? order.slice(tailIndex + 1) : [];
  const hasRequest = requested.head.length + requested.tail.length > 0;
  const missing = requested.head.length > 0 && headIndex < 0 || requested.tail.length > 0 && tailIndex < 0;
  const displaced = requested.head.length > 0 && headIndex > 0 || requested.tail.length > 0 && tailIndex >= 0 && tailIndex !== order.length - 1;
  return { ...mode, requested, order, headIndex, tailIndex, beforeHead, afterTail,
    purgeBeforeHead: beforeHead.filter((name) => String(name).startsWith("dsh-purge")),
    status: mode.supported === false ? "unsupported" : mode.supported === null ? "unknown" : !hasRequest ? "inactive" : missing ? "not-applied" : displaced ? "reordered" : "active",
  };
}

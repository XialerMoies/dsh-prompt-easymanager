// Normalize the host's mid-conversation system update contract for diagnostics.
// This module deliberately does not rewrite live requests. It documents the
// two delivery shapes that DSH may produce after the first turn.

export const SYSTEM_PROMPT_UPDATE_MODES = Object.freeze({
  IN_HISTORY: "in-history",
  REMINDER: "reminder",
  UNKNOWN: "unknown",
});

export function normalizeSystemPromptUpdate(value) {
  if (value === SYSTEM_PROMPT_UPDATE_MODES.IN_HISTORY) return value;
  if (value === SYSTEM_PROMPT_UPDATE_MODES.REMINDER) return value;
  return SYSTEM_PROMPT_UPDATE_MODES.UNKNOWN;
}

export function projectSystemUpdate({ content, mode }) {
  const text = String(content ?? "");
  const normalized = normalizeSystemPromptUpdate(mode);
  if (normalized === SYSTEM_PROMPT_UPDATE_MODES.IN_HISTORY) {
    return { role: "system", content: text, mode: normalized };
  }
  if (normalized === SYSTEM_PROMPT_UPDATE_MODES.REMINDER) {
    return {
      role: "user",
      content: `<system-reminder>\n${text}\n</system-reminder>`,
      mode: normalized,
    };
  }
  return { role: "unknown", content: text, mode: normalized };
}

export function describeSystemPromptUpdate(mode) {
  switch (normalizeSystemPromptUpdate(mode)) {
    case SYSTEM_PROMPT_UPDATE_MODES.IN_HISTORY:
      return {
        label: "原生中途系统消息",
        detail: "当前模型声明支持 in-history；后续系统更新会以 system 消息进入会话历史。",
      };
    case SYSTEM_PROMPT_UPDATE_MODES.REMINDER:
      return {
        label: "提醒消息传递",
        detail: "当前模型不声明 in-history；后续系统更新会以 <system-reminder> 用户消息传递。",
      };
    default:
      return {
        label: "模型能力未知",
        detail: "已更新提示词装配，但当前连接是否支持中途 system 消息尚未确认。",
      };
  }
}

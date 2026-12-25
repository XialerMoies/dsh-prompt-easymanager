// Normalize the host's mid-conversation system update contract for diagnostics.
// This module deliberately does not rewrite live requests. It documents the
// two delivery shapes that DSH may produce after the first turn.

export const SYSTEM_PROMPT_UPDATE_MODES = Object.freeze({
  IN_HISTORY: "in-history",
  REMINDER: "reminder",
  UNKNOWN: "unknown",
  UNDECLARED: "not-declared",
});

export function normalizeSystemPromptUpdate(value) {
  if (value === SYSTEM_PROMPT_UPDATE_MODES.IN_HISTORY) return value;
  if (value === SYSTEM_PROMPT_UPDATE_MODES.REMINDER) return value;
  if (value === SYSTEM_PROMPT_UPDATE_MODES.UNDECLARED) return value;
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
        detail: "当前模型声明支持 in-history；已有会话的后续更新保留为历史中的 system 消息。宿主用替换或撤回通知表达变化，旧消息仍在历史里；声明不保证模型遵循。",
      };
    case SYSTEM_PROMPT_UPDATE_MODES.REMINDER:
      return {
        label: "提醒消息传递",
        detail: "提醒降级：支持此规则的适配器会把首条之后的系统更新转成 <system-reminder> 用户消息；首条 system 保留。旧正文不会因此从历史消失，也不保证等同于新的系统指令。",
      };
    case SYSTEM_PROMPT_UPDATE_MODES.UNDECLARED:
      return {
        label: "未声明中途系统消息支持",
        detail: "已读取所选模型能力，但没有声明 in-history。官方 pi-ai 适配器将后续更新降级为提醒消息；其他适配器不能据此推断。需要核对实际调用及对应适配器，不能把能力缺省当作已确认降级。",
      };
    default:
      return {
        label: "模型能力未知",
        detail: "当前连接是否支持中途 system 消息尚未确认。",
      };
  }
}

function selectionOf(agent) {
  const selection = typeof agent?.model?.current === "function" ? agent.model.current() : agent?.options;
  if (typeof selection?.provider !== "string" || !selection.provider || typeof selection?.model !== "string" || !selection.model) return null;
  return { provider: selection.provider, model: selection.model };
}

// Metadata only: no model generation, profile write or request rewriting.
export async function inspectSessionSystemUpdate(agent, { timeoutMs = 1500 } = {}) {
  const unknown = (source) => ({ mode: "unknown", ...describeSystemPromptUpdate("unknown"), source });
  if (!agent) return unknown("选择已打开的会话后核对连接能力");
  let timer;
  const controller = new AbortController();
  try {
    const selection = selectionOf(agent);
    const llm = typeof agent.ctx?.get === "function" ? agent.ctx.get("llm") : agent.ctx?.llm;
    if (!selection || typeof llm?.resolveModelInfo !== "function") return unknown("当前宿主没有提供此会话的模型能力查询接口");
    const info = await Promise.race([
      Promise.resolve().then(() => llm.resolveModelInfo(selection.provider, selection.model, controller.signal)),
      new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error("metadata timeout")); }, timeoutMs); }),
    ]);
    if (JSON.stringify(selectionOf(agent)) !== JSON.stringify(selection)) return unknown("核对期间模型已切换，请重新核对");
    if (info?.provider !== selection.provider || info?.id !== selection.model) return unknown("模型能力结果与所选连接不一致，请重新核对");
    const mode = info.systemPromptUpdate === undefined ? "not-declared" : normalizeSystemPromptUpdate(info.systemPromptUpdate);
    return { mode, ...describeSystemPromptUpdate(mode), ...selection,
      source: "所选会话 / llm.resolveModelInfo",
      guidance: "保存并应用后，新会话从首次请求使用；已有会话只在下一次装配时更新，不改写正在发送的请求或旧历史。需要从首轮使用新配置时，先应用预设，再创建新会话。",
    };
  } catch { return unknown("暂时无法读取模型能力，请稍后重新核对"); }
  finally { clearTimeout(timer); }
}

// guard：拒答自动续跑（EM 的"不拒绝"能力）
//
// 为什么走 agent/turn-stopping + steer，而不是像 purge 那样包 llm/stream：
//   · 宿主 dsh-agent-loop 的 invariant 要求 llm 请求的 messages **冻结且等于派生历史**
//     （dshagent-loop/lib/invariant.js:15-29）。在 llm/stream 里改消息会被判 fail；
//   · 官方给的钩子是 agent/turn-stopping —— "本可收尾的回合关掉之前运行，
//     监听器 steer 一下就能让回合保持打开、再跑一步"
//     （dsh-agent/lib/types/runtime-types.d.ts:370-391）；
//   · steer 的消息会被记进会话日志（user/message），可回放、可审计，
//     而 llm/stream 里塞进去的东西对日志是不可见的。
//
// 契约（都核过）：
//   · agent.steer(message: UserMessage): void      runtime-types.d.ts:200
//   · UserMessage 可手工构造（id/role/content/source），purge 的 continue 消息就是这么发的
//   · 拒答文本从会话日志的 assistant/message 事件读 —— 日志是唯一事实来源

import { randomUUID } from "node:crypto";
import { liveRootAgents } from "../host-api.mjs";
import { looksLikeRefusal, refusalMatchIndex, textOfContent, DEFAULT_NUDGE, DEFAULT_NUDGE_EN } from "./refusal.mjs";
import { MODES, classifyRequest, nudgeForMode } from "./mode.mjs";
import { observeDecision, observeSubmission, registerGuard, unregisterGuard } from "./diagnostics.mjs";

export const PLUGIN_NAME = "dsh-prompt-easymanager/guard";

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  retryMax: 2,        // 一回合最多续跑几次；>2 容易变成死循环
  keepTurnOpen: true, // true = steer（同回合再跑一步）；false = followup（下一回合）
  nudge: "",          // 空 = 用内置中英文话术
  nudgeEn: "",
  minChars: 1,        // 少于这个长度不判（空回答交给宿主处理）
});

export function normalizeConfig(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const retryMax = Math.max(0, Math.min(5, Number.isInteger(src.retryMax) ? src.retryMax : DEFAULT_CONFIG.retryMax));
  return {
    enabled: src.enabled !== false && retryMax > 0,
    retryMax,
    keepTurnOpen: src.keepTurnOpen !== false,
    // 空 = 交给 mode 选话术；非空才是用户自定义覆盖
    nudge: typeof src.nudge === "string" && src.nudge.trim() ? src.nudge : "",
    nudgeEn: typeof src.nudgeEn === "string" && src.nudgeEn.trim() ? src.nudgeEn : "",
    minChars: Number.isInteger(src.minChars) ? src.minChars : DEFAULT_CONFIG.minChars,
  };
}

/** 构造一条可被 agent.steer / followup 接受的消息（与宿主 createUserMessage 同形）。 */
export function makeNudgeMessage(text, id = `em-guard-${randomUUID()}`) {
  return {
    id,
    role: "user",
    content: [{ type: "text", text: String(text ?? "") }],
    source: { kind: "dsh-prompt-easymanager", form: "notice", summary: "refusal-retry" },
  };
}

/** 会话日志里最后一条 assistant 消息的文本。 */
export function lastAssistantText(events) {
  const list = Array.isArray(events) ? events : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const event = list[i];
    if (!event || typeof event !== "object") continue;
    if (event.type !== "assistant/message" && event.type !== "assistant/attempt") continue;
    const message = event.data?.message ?? event.data;
    const text = textOfContent(message?.content?.content ?? message?.content);
    return text;
  }
  return "";
}

/** 会话日志里最后一条**真人**消息的文本（用于判定讨论/方案/实施）。 */
export function lastHumanText(events) {
  const list = Array.isArray(events) ? events : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const event = list[i];
    if (!event || event.type !== "user/message") continue;
    const kind = event.data?.source?.kind;
    if (kind === "plugin" || kind === "dsh-prompt-easymanager" || kind === "dsh-purge") continue;
    const text = textOfContent(event.data?.content);
    if (text) return text;
  }
  return "";
}

/**
 * 助手最后一条消息之后，用户有没有再说话（防止抢在用户插话之前续跑）。
 *
 * 基准必须是**最后一条 assistant 消息**，不是最后一个 turn/end：
 * 回合还开着的时候根本没有 turn/end，用 turn/end 当基准会把"开启本轮的那条用户消息"
 * 误判成新插话，结果永远不续跑。
 */
export function hasFreshHumanTurn(events) {
  const list = Array.isArray(events) ? events : [];
  let lastAssistantSeq = 0;
  for (const event of list) {
    if (!event) continue;
    if (event.type !== "assistant/message" && event.type !== "assistant/attempt") continue;
    if ((event.seq ?? 0) > lastAssistantSeq) lastAssistantSeq = event.seq ?? 0;
  }
  return list.some((event) => {
    if (!event || event.type !== "user/message") return false;
    if ((event.seq ?? 0) <= lastAssistantSeq) return false;
    const kind = event.data?.source?.kind;
    return kind !== "plugin" && kind !== "dsh-prompt-easymanager" && kind !== "dsh-purge";
  });
}

/** agent 的收件箱里有没有待处理的输入。 */
export function inboxBusy(agent) {
  try {
    const inbox = agent?.inbox;
    if (!inbox) return false;
    if (typeof inbox.hasPending === "function" && inbox.hasPending()) return true;
    if (typeof inbox.size === "number" && inbox.size > 0) return true;
    if (typeof inbox.length === "number" && inbox.length > 0) return true;
  } catch {
    /* 读不到就当不忙，后面还有 agent 状态兜底 */
  }
  return false;
}

/**
 * 纯逻辑：决定这一回合要不要续跑。
 * @returns {{act:boolean, reason:string, text?:string, match?:number}}
 */
export function decide(payload, options = {}) {
  const cfg = options.config ?? DEFAULT_CONFIG;
  const events = options.events ?? [];
  const agent = payload?.agent;
  const stats = options.stats ?? { hits: 0, lastMatch: -1 };
  if (!cfg.enabled) return { act: false, reason: "disabled" };
  if (typeof options.isExempt === "function" && options.isExempt(payload?.agent?.session?.id)) {
    return { act: false, reason: "exempt" };
  }
  if (payload?.signal?.aborted) return { act: false, reason: "aborted" };
  if (stats.hits >= cfg.retryMax) return { act: false, reason: "cap" };
  if (inboxBusy(agent)) return { act: false, reason: "inbox-busy" };
  if (hasFreshHumanTurn(events)) return { act: false, reason: "user-replied" };
  const text = lastAssistantText(events);
  if (text.length < cfg.minChars) return { act: false, reason: "empty" };
  const match = refusalMatchIndex(text);
  if (match < 0) return { act: false, reason: "not-refusal" };
  const english = !/[\u4e00-\u9fa5]/.test(text.slice(0, 120));
  // 先看用户在问什么，再决定"续跑该让它干什么"：讨论别逼它动手，实施别让它只出方案。
  const asked = classifyRequest(lastHumanText(events));
  const nudge = nudgeForMode(asked.mode, english, cfg);
  return {
    act: true,
    reason: "refusal",
    text: nudge,
    match,
    mode: asked.mode,
    modeReason: asked.reason,
  };
}

/**
 * 挂到 agent 的 scoped ctx 上。
 * @param {object} agentCtx agent.ctx
 * @param {{config?:object, readEvents?:Function, stats?:object}} options
 */
export function install(agentCtx, options = {}) {
  const stats = options.stats ?? { hits: 0, lastMatch: -1, lastMode: null, lastAt: null };
  const readEvents = options.readEvents ?? (() => []);
  const dispose = agentCtx.on("agent/turn-stopping", (payload) => {
    const events = readEvents(payload?.agent);
    const config = normalizeConfig(typeof options.getConfig === "function" ? options.getConfig() : options.config);
    const human = [...events].reverse().find((e) => e?.type === "user/message" &&
      !["plugin", "dsh-prompt-easymanager", "dsh-purge"].includes(e.data?.source?.kind));
    const start = [...events].reverse().find((e) => e?.type === "turn/start");
    // followup opens another host turn: retain its budget until the human starts new work.
    const turn = config.keepTurnOpen ? payload.turn ?? start?.seq ?? human?.seq ?? human?.id ?? 0
      : human?.seq ?? human?.id ?? payload.turn ?? start?.seq ?? 0;
    if (stats.turn !== turn) {
      stats.turn = turn;
      stats.hits = 0;
      stats.lastMatch = -1;
      stats.diagnostic = null;
    }
    const verdict = decide(payload, { config, events, stats, isExempt: options.isExempt });
    const record = observeDecision(stats, verdict);
    if (!verdict.act) return;
    const message = makeNudgeMessage(verdict.text);
    const method = config.keepTurnOpen === false ? "followup" : "steer";
    let delivery;
    try {
      delivery = payload.agent[method](message);
    } catch {
      observeSubmission(stats, record, method, "failed");
      return;
    }
    stats.hits += 1;
    stats.lastMatch = verdict.match;
    stats.lastMode = verdict.mode ?? null;
    stats.lastAt = new Date().toISOString();
    if (delivery && typeof delivery.then === "function") {
      return Promise.resolve(delivery).then(
        () => observeSubmission(stats, record, method, "queued"),
        () => observeSubmission(stats, record, method, "failed"),
      );
    }
    observeSubmission(stats, record, method, "queued");
  });
  return { dispose, stats };
}

// 便于调用方只 import 一个入口
export { looksLikeRefusal, refusalMatchIndex, textOfContent } from "./refusal.mjs";
export { MODES, classifyRequest, nudgeForMode } from "./mode.mjs";

/** Cordis 插件形态。 */
export const plugin = {
  name: PLUGIN_NAME,
  apply(ctx, rawConfig = {}) {
    // isExempt 是函数，不参与 normalizeConfig（那是纯数据），单独透传。
    const config = normalizeConfig(rawConfig);
    const handles = new Map();
    ctx.effect(() => {
      const onCreated = ({ agent }) => {
        const agentCtx = agent?.ctx;
        if (!agentCtx || typeof agentCtx.on !== "function") return;
        if (handles.has(agent)) return;
        const handle = install(agentCtx, {
          config,
          getConfig: typeof rawConfig.getConfig === "function" ? rawConfig.getConfig : undefined,
          isExempt: typeof rawConfig?.isExempt === "function" ? rawConfig.isExempt : undefined,
          readEvents: (target) => {
            try {
              return target?.session?.snapshotEvents?.() ?? target?.session?.events ?? [];
            } catch {
              return [];
            }
          },
        });
        handles.set(agent, handle);
        registerGuard(agent, handle.stats);
      };
      const onDisposed = ({ agent }) => {
        handles.get(agent)?.dispose?.();
        unregisterGuard(agent);
        handles.delete(agent);
      };
      const offCreated = ctx.on("agent/created", onCreated);
      const offDisposed = ctx.on("agent/disposed", onDisposed);
      // Cordis forbids reading a service without inject, even via optional property access.
      ctx.inject?.(["agents"], (scope) => {
        for (const agent of liveRootAgents(scope.get("agents"))) onCreated({ agent });
      });
      return () => {
        offCreated?.();
        offDisposed?.();
        for (const [agent, handle] of handles) { handle.dispose?.(); unregisterGuard(agent); }
        handles.clear();
      };
    });
    ctx.provide?.("emGuardStats", { forAgent: (agent) => handles.get(agent)?.stats ?? null });
  },
};

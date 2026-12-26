// Session assignments and agent lifecycle. Explicit empty selection overrides global defaults.
import { sessionKey, sessionIdOf, isTopLevelSession, uniq } from "./session-identity.mjs";
import { createOverrideHooks } from "./session-overrides.mjs";
import { createAttachments } from "./session-attachments.mjs";
import { isFraming, framingMode, describeFraming } from "./prompt-framing.mjs";
export { sessionKey } from "./session-identity.mjs";
import { previewSession } from "./session-preview.mjs";
import { inspectSessionSystemUpdate } from "./system-prompt-update.mjs";
import { sectionSnapshot } from "./request-evidence.mjs";

import { listSectionsForAgent } from "./session-sections.mjs";

const SECTION_DEFAULT = "prompt-manager:session-system-prompt";

export function createSessionInjector({
  resolvePrompt,
  sectionName = SECTION_DEFAULT,
  saveState,
  topLevelOnly = true,
  getSectionOverrides,
  isEnabled,
  getToolText,
  getApprovalFacts,
  contextEnabled,
} = {}) {
  const explicit = new Map();

  let defaults = [];

  const agents = new Map();

  const attempts = new Map();

  const seenAgentIds = [];

  const SELF_PREFIX = "prompt-manager:";
  const framingPrompts = (id) => resolvedIds(id).map((pid) => resolvePrompt?.(pid)).filter(isFraming);
  const overrides = createOverrideHooks({ getSectionOverrides, getToolText, getFraming: framingPrompts, getApprovalFacts, contextEnabled, log });
  const { hook: hookSectionOverrides, readOriginal: READ_ORIGINAL } = overrides;
  const mounts = createAttachments({
    resolvePrompt,
    sectionName,
    findAgent,
    resolvedIds,
    record,
    agentIds: () => [...agents.keys()],
    onFraming: hookSectionOverrides,
  });
  const { attach, detach, isAttachedId } = mounts;

  function log(...args) {
    try {
      console.warn("[prompt-manager]", ...args);
    } catch {}
  }

  function record(sessionId, outcome, detail, extra) {
    attempts.set(sessionId, {
      outcome,
      detail: detail ?? null,
      at: Date.now(),
      ...(extra ? { extra } : {}),
    });
    if (outcome !== "attached" && outcome !== "skipped" && outcome !== "partial") {
      log("挂载未完成:", sessionId, outcome, detail ?? "");
    }
  }

  function findAgent(sessionId) {
    if (agents.has(sessionId)) return agents.get(sessionId);
    const k = sessionKey(sessionId);
    for (const [agentId, agent] of agents) {
      if (sessionKey(agentId) === k) return agent;
    }
    return undefined;
  }

  function explicitEntry(sessionId) {
    if (explicit.has(sessionId)) return { key: sessionId, value: explicit.get(sessionId) };
    const k = sessionKey(sessionId);
    for (const [id, value] of explicit) {
      if (sessionKey(id) === k) return { key: id, value };
    }
    return undefined;
  }

  function resolvedIds(sessionId) {
    const e = explicitEntry(sessionId);
    if (e) return [...e.value];
    if (isEnabled && isEnabled(sessionId) === false) return [];
    return [...defaults];
  }

  function sourceOf(sessionId) {
    return explicitEntry(sessionId) ? "explicit" : "default";
  }

  function unknownIds(ids) {
    return ids.filter((id) => !(typeof resolvePrompt === "function" && resolvePrompt(id)));
  }

  function persist() {
    if (typeof saveState !== "function") return;
    try {
      saveState({
        version: 2,
        defaults: [...defaults],
        assignments: Object.fromEntries(explicit),
      });
    } catch (err) {
      log("持久化失败", err?.message);
    }
  }

  function register(agent) {
    if (topLevelOnly && !isTopLevelSession(agent)) return false;
    const agentId = sessionIdOf(agent);
    if (!agentId) return false;
    agents.set(agentId, agent);
    if (!seenAgentIds.includes(agentId)) seenAgentIds.push(agentId);
    hookSectionOverrides(agent, agentId);

    const e = explicitEntry(agentId);
    if (e) {
      attach(e.key);
    } else if (defaults.length > 0) {
      attach(agentId);
    }
    return true;
  }

  return {
    restore(state) {
      explicit.clear();
      defaults = [];
      const raw = state?.assignments;
      if (raw && typeof raw === "object") {
        for (const [id, value] of Object.entries(raw)) {
          if (typeof id !== "string" || !id) continue;

          if (typeof value === "string") {
            if (value && value !== "none") explicit.set(id, [value]);
            else explicit.set(id, []);
            continue;
          }
          if (Array.isArray(value)) explicit.set(id, uniq(value));
        }
      }
      if (Array.isArray(state?.defaults)) defaults = uniq(state.defaults);
    },

    snapshot() {
      return {
        version: 2,
        defaults: [...defaults],
        assignments: Object.fromEntries(explicit),
      };
    },

    getDefaults() {
      return [...defaults];
    },

    setDefaults(ids) {
      const unknown = unknownIds(uniq(ids));
      if (unknown.length > 0) {
        return {
          ok: false,
          error: `提示词库里没有：${unknown.join("、")}`,
          defaults: [...defaults],
        };
      }
      defaults = uniq(ids);
      persist();

      let refreshed = 0;
      for (const agentId of agents.keys()) {
        if (!explicitEntry(agentId)) {
          if (attach(agentId)) refreshed += 1;
        }
      }
      return { ok: true, defaults: [...defaults], refreshed };
    },

    promptsOf(sessionId) {
      return resolvedIds(sessionId);
    },

    pruneMissing() {
      const alive = (id) => typeof resolvePrompt === "function" && !!resolvePrompt(id);
      const dropped = { defaults: [], sessions: {} };

      const keptDefaults = defaults.filter(alive);
      if (keptDefaults.length !== defaults.length) {
        dropped.defaults = defaults.filter((id) => !alive(id));
        defaults = keptDefaults;
      }

      const touched = new Set();
      for (const [sid, ids] of [...explicit.entries()]) {
        const kept = ids.filter(alive);
        if (kept.length !== ids.length) {
          dropped.sessions[sid] = ids.filter((id) => !alive(id));
          explicit.set(sid, kept);
          touched.add(sid);
        }
      }

      if (dropped.defaults.length > 0) {
        for (const agentId of agents.keys()) {
          if (!explicitEntry(agentId)) touched.add(agentId);
        }
      }

      for (const sid of touched) attach(sid);

      if (dropped.defaults.length > 0 || Object.keys(dropped.sessions).length > 0) persist();
      return dropped;
    },

    stateOf(sessionId) {
      const ids = resolvedIds(sessionId);
      return {
        promptIds: ids,
        source: sourceOf(sessionId),
        attached: isAttachedId(sessionId),
        agentLive: findAgent(sessionId) !== undefined,
      };
    },

    assign(sessionId, promptIds) {
      if (typeof sessionId !== "string" || !sessionId) {
        return { ok: false, outcome: "bad-session", error: "sessionId 不能为空" };
      }
      const k = sessionKey(sessionId);

      for (const id of [...explicit.keys()]) {
        if (sessionKey(id) === k && id !== sessionId) explicit.delete(id);
      }

      if (promptIds === null || promptIds === undefined) {
        explicit.delete(sessionId);
        attach(sessionId);
        persist();
        return {
          ok: true,
          outcome: attempts.get(sessionId)?.outcome ?? "untried",
          promptIds: resolvedIds(sessionId),
          source: "default",
        };
      }

      const ids = uniq(Array.isArray(promptIds) ? promptIds : [promptIds]);

      const unknown = unknownIds(ids);
      if (unknown.length > 0) {
        record(sessionId, "unknown-prompt", `提示词库里没有：${unknown.join("、")}`);
        return {
          ok: false,
          outcome: "unknown-prompt",
          error: `提示词库里没有：${unknown.join("、")}`,
          promptIds: ids,
        };
      }
      explicit.set(sessionId, ids);
      attach(sessionId);
      persist();
      const entry = attempts.get(sessionId);
      return {
        ok: true,
        outcome: entry?.outcome ?? "untried",
        detail: entry?.detail ?? null,
        promptIds: resolvedIds(sessionId),
        source: "explicit",
      };
    },

    handleAgentCreated(agent) {
      register(agent);
    },

    reattachAll() {
      let n = 0;
      try {
        for (const agentId of agents.keys()) {
          if (attach(agentId)) n += 1;
        }
      } catch (err) {
        log("reattachAll 失败", err?.message);
      }
      return n;
    },

    seedAgents(agentList) {
      let n = 0;
      try {
        for (const agent of agentList ?? []) {
          if (register(agent)) n += 1;
        }
      } catch (err) {
        log("seedAgents 失败", err?.message);
      }
      return n;
    },

    handleAgentDisposed(agent) {
      const agentId = sessionIdOf(agent);
      if (!agentId) return;
      overrides.remove(agentId);
      agents.delete(agentId);
      const k = sessionKey(agentId);
      for (const id of mounts.ids()) {
        if (sessionKey(id) === k) detach(id);
      }
    },

    prune(exists) {
      if (typeof exists !== "function") return { removed: 0, kept: 0 };
      let removed = 0;
      for (const id of [...explicit.keys()]) {
        let alive = true;
        try {
          alive = exists(id) === true;
        } catch {
          alive = true;
        }
        if (!alive) {
          explicit.delete(id);
          attempts.delete(id);
          removed += 1;
        }
      }
      if (removed > 0) persist();
      return { removed, kept: explicit.size };
    },

    explain() {
      const ids = new Set([...explicit.keys(), ...agents.keys(), ...mounts.ids(), ...attempts.keys()]);
      return [...ids].map((id) => {
        const attempt = attempts.get(id);
        const entries = mounts.entriesFor(id);
        return {
          sessionId: id,
          key: sessionKey(id),
          promptIds: resolvedIds(id),
          source: sourceOf(id),
          agentLive: findAgent(id) !== undefined,
          attached: isAttachedId(id),
          attachedPrompts: entries.map((e) => ({
            promptId: e.promptId,
            mode: e.mode,
            order: e.order,
            ...(e.position ? { position: e.position } : {}),
          })),
          outcome: attempt ? attempt.outcome : "untried",
          detail: attempt ? attempt.detail : null,
        };
      });
    },

    explainOne(sessionId) {
      const found = this.explain().find((e) => sessionKey(e.sessionId) === sessionKey(sessionId));
      if (found) return found;
      return {
        sessionId,
        key: sessionKey(sessionId),
        promptIds: resolvedIds(sessionId),
        source: sourceOf(sessionId),
        agentLive: findAgent(sessionId) !== undefined,
        attached: isAttachedId(sessionId),
        attachedPrompts: [],
        outcome: "unknown",
        detail: "该会话从未被登记",
      };
    },

    seenAgentIds() {
      return [...seenAgentIds];
    },

    async inspectContexts(sessionId) {
      const agent = sessionId ? findAgent(sessionId) : agents.values().next().value;
      if (sessionId && !agent) return { status: "unavailable", name: "approval:policy", reason: "未找到指定会话，请核对 ID 或在 DSH 打开该会话；保存设置不受影响" };
      return overrides.inspectContexts(agent, sessionIdOf(agent));
    },

    async listSections(sessionId) {
      let agent = findAgent(sessionId);
      if (!agent && !sessionId && agents.size > 0) agent = agents.values().next().value;
      const found = await listSectionsForAgent({
        agent,
        readOriginal: READ_ORIGINAL,
        selfPrefix: SELF_PREFIX,
        sessionIdOf,
      });
      const mode = framingMode(agent?.ctx?.systemPrompt, agent);
      if (!agent || found.outcome !== "ok") return { ...found, framing: describeFraming(null, [], mode) };
      const framing = framingPrompts(sessionIdOf(agent));
      if (framing.length === 0) return { ...found, framing: describeFraming({ sections: found.sections }, [], mode) };
      try {
        const actual = await agent.ctx.systemPrompt.assemble({ agent, scope: agent });
        return { ...found, framing: describeFraming(actual, framing, mode) };
      } catch {
        return { ...found, framing: { ...mode, status: "unknown", reason: "原生段落已读取，实际头尾顺序暂时无法核对。" } };
      }
    },

    async inspectPrompt(sessionId) {
      const agent = sessionId ? findAgent(sessionId) : null;
      if (!agent) return { outcome: "unavailable", reason: "请先在 DSH 打开要核对的会话，再重新读取。" };
      try {
        const sp = agent.ctx?.systemPrompt;
        if (typeof sp?.assemble !== "function") return { outcome: "unavailable", reason: "宿主未提供该会话的装配接口。" };
        const assembly = await sp.assemble({ agent, scope: agent });
        if (!Array.isArray(assembly?.sections)) return { outcome: "unavailable", reason: "宿主未返回可核对的段落。" };
        return { outcome: "ok", sessionId: sessionIdOf(agent), mode: framingMode(sp, agent), update: await inspectSessionSystemUpdate(agent), sectionSnapshot: sectionSnapshot(assembly.sections),
          sections: assembly.sections.map((s) => ({ name: s.name, text: s.text ?? "" })) };
      } catch (error) { return { outcome: "unavailable", reason: "装配核对失败：" + error.message }; }
    },

    async preview(sessionId, options = {}) {
      return previewSession({
        sessionId,
        ...options,
        findAgent,
        resolvePrompt,
        resolvedIds,
        sourceOf,
        getSectionOverrides,
      });
    },

    disposeAll() {
      for (const sessionId of mounts.ids()) detach(sessionId);
      overrides.disposeAll();
      agents.clear();
    },
  };
}

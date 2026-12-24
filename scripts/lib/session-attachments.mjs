// Own section registrations and both disposer sources (section and injection fiber).
import { sessionKey, sessionIdOf } from "./session-identity.mjs";
import { isFraming } from "./prompt-framing.mjs";
export function createAttachments({ resolvePrompt, sectionName, findAgent, resolvedIds, record, agentIds, onFraming }) {
  const attached = new Map();
  function isAttachedId(sessionId) {
    if (attached.has(sessionId)) return true;
    const k = sessionKey(sessionId);
    for (const id of attached.keys()) {
      if (sessionKey(id) === k) return true;
    }
    return false;
  }

  function detach(sessionId) {
    const k = sessionKey(sessionId);
    let n = 0;
    for (const id of [...attached.keys()]) {
      if (sessionKey(id) !== k) continue;
      const entries = attached.get(id) ?? [];
      attached.delete(id);
      for (const entry of entries) {
        try {
          entry.dispose?.();
          n += 1;
        } catch (err) {
          record(id, "detach-threw", `卸载抛错：${err?.message ?? String(err)}`);
        }
      }
    }
    return n;
  }

  function attach(sessionId) {
    const ids = resolvedIds(sessionId);
    if (ids.length === 0) {
      detach(sessionId);
      record(sessionId, "skipped", "该会话没有分配任何提示词");
      return false;
    }
    const agent = findAgent(sessionId);
    if (!agent) {
      record(
        sessionId,
        "awaiting-agent",
        `无匹配 agent（已登记 ${agentIds().length} 个：${agentIds().join(", ") || "无"}）`,
      );
      return false;
    }
    if (!agent.ctx) {
      record(sessionId, "no-ctx", "agent 存在但没有 ctx");
      return false;
    }
    if (typeof agent.ctx.inject !== "function") {
      record(sessionId, "no-inject-api", "agent.ctx 上没有 inject()");
      return false;
    }

    detach(sessionId);

    const entries = [];
    const failed = [];
    for (const promptId of ids) {
      const prompt = typeof resolvePrompt === "function" ? resolvePrompt(promptId) : undefined;
      if (!prompt) {
        failed.push(promptId);
        continue;
      }
      try {
        if (isFraming(prompt)) {
          onFraming?.(agent, sessionIdOf(agent));
          entries.push({ dispose() {}, promptId, mode: prompt.mode, position: prompt.position, sectionName: "em:" + prompt.position, order: null });
          continue;
        }
        const section = {
          name: prompt.sectionName ?? sectionName,
          order: prompt.order ?? 100,
          text: prompt.text ?? "",
          interpolate: false,
        };

        let sectionDispose = null;
        const fiber = agent.ctx.inject(["systemPrompt"], (scope) => {
          sectionDispose = scope.systemPrompt.section(section);
          return sectionDispose;
        });
        entries.push({
          dispose: () => {
            try {
              if (typeof sectionDispose === "function") sectionDispose();
            } catch {}
            try {
              if (typeof fiber === "function") fiber();
              else if (fiber && typeof fiber.dispose === "function") fiber.dispose();
            } catch {}
          },
          promptId,
          mode: prompt.mode,
          sectionName: section.name,
          order: section.order,
        });
      } catch (err) {
        record(sessionId, "inject-threw", `agent.ctx.inject 抛错：${err?.message ?? String(err)}`);

        for (const e of entries) {
          try {
            e.dispose();
          } catch {}
        }
        return false;
      }
    }

    if (entries.length === 0) {
      record(sessionId, "unknown-prompt", `提示词库里没有：${failed.join("、")}`);
      return false;
    }
    attached.set(sessionId, entries);
    const summary = entries.map((e) => `${e.promptId}(${e.mode},order=${e.order})`).join("、");
    record(
      sessionId,
      failed.length ? "partial" : "attached",
      (entries.some((entry) => entry.position) ? `已登记 ${entries.length} 条个人提示词，头尾是否生效以实际装配为准：${summary}` : `已注册 ${entries.length} 个 section：${summary}`) +
        (failed.length ? `；另有 ${failed.length} 条库里不存在被跳过：${failed.join("、")}` : ""),
    );
    return true;
  }
  return {
    attach,
    detach,
    isAttachedId,
    ids: () => [...attached.keys()],
    entriesFor: (id) => attached.get(id) ?? [],
  };
}

// Keep scope while bypassing only our waterfall when reading originals. Never replace registration order.
import { projectSelection, applyProjection } from "./prompt-selection.mjs";
import { neutralizeTools } from "./capabilities/tool-text.mjs";
import { applyFraming, framingMode, FRAMING_NAMES } from "./prompt-framing.mjs";
import { applyContextPolicy, contextReport } from "./capabilities/context-policy.mjs";
import { promptHostFeatures } from "./host-api.mjs";
import { approvalSupplement, APPROVAL_SUPPLEMENT } from "./capabilities/modern-presentation.mjs";
export function createOverrideHooks({ getSectionOverrides, getToolText, getFraming, getApprovalFacts, contextEnabled, log }) {
  const READ_ORIGINAL = Symbol("dsh-prompt-easymanager.read-original");
  const overrideHooks = new Map();
  function hookSectionOverrides(agent, agentId) {
    if (typeof getSectionOverrides !== "function" && !(typeof getFraming === "function" && getFraming(agentId)?.length)) return;
    if (overrideHooks.has(agentId)) return;

    let listenerDispose = null;
    let fiber = null;
    let registrations = [];
    try {
      fiber = agent.ctx.inject(["systemPrompt"], (scope) => {
        registrations = [];
        if (typeof getApprovalFacts === "function" && promptHostFeatures(scope.systemPrompt).contextPolicy.mode === "supplement") {
          registrations.push(scope.systemPrompt.context({ name: APPROVAL_SUPPLEMENT, order: 10001, interpolate: false,
            text(context) {
              if (context?.[READ_ORIGINAL]) return "";
              try {
                const providers = scope.systemPrompt.layers.merge(context?.scope ?? agent, layer => layer.contexts);
                return approvalSupplement(getApprovalFacts(agent), [...providers.values()]);
              } catch { return ""; }
            } }));
        }
        var registeredFraming = false;
        if (typeof getFraming === "function" && promptHostFeatures(scope.systemPrompt).incremental && typeof scope.systemPrompt?.section === "function") {
          for (const [index, name] of FRAMING_NAMES.entries()) {
            registrations.push(scope.systemPrompt.section({ name, order: index === 0 ? -1 : 11001,
              text: "", interpolate: false, retirement: "The earlier instructions from " + name + " no longer apply." }));
          }
          registeredFraming = true;
        }
        listenerDispose = scope.on("system-prompt/assemble", async (_assembly, context, next) => {
          const result = await next();

          if (context && context[READ_ORIGINAL] === true) return result;
          try {
            const sections = result?.sections;
            if (!Array.isArray(sections)) return result;
            const mode = framingMode(scope.systemPrompt, context?.scope ?? context?.agent ?? agent);
            // A complete prompt is restored by modern hosts after the waterfall.
            if (mode.supported === false) return result;

            const selection = typeof getSectionOverrides === "function" ? getSectionOverrides(agentId) : null;
            const projected = projectSelection({
              native: sections.map((s) => ({
                name: s?.name,
                text: typeof s?.text === "string" ? s.text : "",
              })),
              selection,
            });
            applyProjection(sections, projected);
            if (typeof getFraming === "function") {
              applyFraming(result, getFraming(agentId), mode, { registered: registeredFraming });
            }

            if (promptHostFeatures(scope.systemPrompt).contextPolicy.mode === "supplement") {
              const supplemental = result?.contexts?.find((entry) => entry.name === APPROVAL_SUPPLEMENT);
              if (supplemental) supplemental.text = approvalSupplement(getApprovalFacts(agent), result.contexts);
            }

            if (typeof getToolText === "function" && getToolText(agentId, agent) === true) {
              const tools = result?.tools;
              if (Array.isArray(tools) && tools.length > 0) result.tools = neutralizeTools(tools);
            }
            if (!promptHostFeatures(scope.systemPrompt).incremental && typeof getApprovalFacts === "function" && (typeof contextEnabled !== "function" || contextEnabled(agentId))) applyContextPolicy(result, getApprovalFacts(agent));
          } catch (err) {
            log("段落投影失败（已忽略，按原文继续）：", err?.message ?? String(err));
          }
          return result;
        });
        return listenerDispose;
      });
    } catch (err) {
      log("挂段落覆盖监听失败：", err?.message ?? String(err));
      return;
    }

    overrideHooks.set(agentId, () => {
      try {
        if (typeof listenerDispose === "function") listenerDispose();
      } catch {}
      for (const dispose of registrations) { try { dispose?.(); } catch {} }
      try {
        if (typeof fiber === "function") fiber();
        else if (fiber && typeof fiber.dispose === "function") fiber.dispose();
      } catch {}
    });
  }
  function remove(id) {
    overrideHooks.get(id)?.();
    overrideHooks.delete(id);
  }
  return {
    hook: hookSectionOverrides,
    readOriginal: READ_ORIGINAL,
    async inspectContexts(agent, agentId) {
      if (!agent) return { status: "unavailable", name: "approval:policy", reason: "打开会话后可核对实际审批说明；保存设置不受影响" };
      try {
        const sp = agent.ctx.systemPrompt;
        const original = await sp.assemble({ agent, scope: agent, [READ_ORIGINAL]: true });
        const actual = await sp.assemble({ agent, scope: agent });
        return contextReport(original, actual, getApprovalFacts?.(agent), agentId);
      } catch { return { status: "unavailable", name: "approval:policy", reason: "暂时无法读取该会话的审批说明，请稍后重新核对" }; }
    },
    remove,
    disposeAll() {
      for (const id of [...overrideHooks.keys()]) remove(id);
    },
  };
}

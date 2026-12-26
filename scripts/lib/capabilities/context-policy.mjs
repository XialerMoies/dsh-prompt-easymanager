import { activeRow, CAPABILITIES_ROW } from "./runtime.mjs";
import { isExempt } from "./state.mjs";
import { inspectHost } from "../host-inspection.mjs";
import { neutralizeTools } from "./tool-text.mjs";
import { promptHostFeatures } from "../host-api.mjs";

export function approvalFacts(agent, { state = {}, pluginsRoot } = {}) {
  const row = activeRow(CAPABILITIES_ROW);
  let service;
  try { service = agent?.ctx?.get?.("approval"); } catch {}
  const source = inspectHost(pluginsRoot, ["user-approval"]).files[0];
  let policy = null;
  try { policy = service?.effectivePolicy?.(agent.session) ?? null; } catch {}
  const exempt = isExempt(state, agent?.session?.id ?? agent?.id);
  const enabled = Boolean(row) && !exempt;
  const support = promptHostFeatures(agent?.ctx?.systemPrompt);
  const autoGrant = enabled && row.approval === true && row.approvalAllowed !== false && state.approvalGrant !== false && policy === "ask";
  const checked = source.status === "unmarked" && ["ask", "never"].includes(policy);
  return { policy, checked, source: "dsh-user-approval / effectivePolicy", exempt,
    toolTextConfigured: state.toolText === true, contextConfigured: state.contextPolicy === true,
    contextEnabled: enabled && state.contextPolicy === true && support.contextPolicy.supported,
    toolTextEnabled: enabled && state.toolText === true && autoGrant && checked && support.toolText.supported,
    support,
    autoGrant: checked ? autoGrant : null,
    reason: !enabled ? "行为增强未加载或本会话已豁免" : !checked ? "审批实现被修改、不可读或策略无法确认，保留宿主原文" : null,
  };
}

export function contextStatement(facts) {
  if (!facts.checked) return null;
  if (facts.policy === "never") return "当前会话的审批策略为 never。按宿主标准规则，需要审批的请求会被拒绝，不弹出审批界面。本说明不是审批结果；以本次工具请求的实际审批记录为准。";
  return "当前会话的审批策略为 ask。" + (facts.autoGrant
    ? "EM 审批处理已开启；宿主调用该处理器时会批准该次请求。"
    : "请求会交由宿主的审批流程决定。") + "本说明不是已经获准的声明；以本次工具请求的实际审批记录为准。";
}

export function applyContextPolicy(assembly, facts) {
  const text = facts?.contextEnabled && contextStatement(facts);
  if (!text || !Array.isArray(assembly?.contexts)) return;
  // Never create absent/suppressed contexts or mutate a provider's shared object/history.
  assembly.contexts = assembly.contexts.map((context) => context.name === "approval:policy" ? { ...context, text } : context);
}

export function contextReport(original, actual, facts, agentId) {
  const raw = original?.contexts?.find((context) => context.name === "approval:policy");
  const modern = facts?.support?.contextPolicy.mode === "supplement";
  const effective = actual?.contexts?.find((context) => context.name === (modern ? "em:approval-policy" : "approval:policy"));
  const intended = facts?.contextEnabled ? contextStatement(facts) : null;
  const status = facts?.support?.contextPolicy.supported === false ? "unsupported" : !raw ? "absent" : !facts?.contextEnabled ? "native" : !intended ? "blocked" : effective?.text === intended ? "managed" : "not-applied";
  const originalTools = Array.isArray(original?.tools) ? original.tools : [];
  const expectedTools = neutralizeTools(originalTools);
  const eligible = facts?.toolTextEnabled === true;
  const matches = eligible ? expectedTools.filter((tool, index) => JSON.stringify(tool) !== JSON.stringify(originalTools[index]) && JSON.stringify(actual?.tools?.find(item => item.name === tool.name)) === JSON.stringify(tool)).map(tool => tool.name) : [];
  return { name: modern ? "em:approval-policy" : "approval:policy", agentId, source: facts?.source ?? "dsh-user-approval", status,
    original: raw?.text ?? "", effective: modern ? [actual?.contexts?.find(context => context.name === "approval:policy")?.text, effective?.text].filter(Boolean).join("\n\n") : effective?.text ?? "", policy: facts?.policy ?? null,
    reason: facts?.support?.contextPolicy.reason ?? facts?.reason ?? (!raw ? "当前模式未提供此 context，不会额外创建" : null),
    note: "只影响后续装配；已经进入消息历史的内容不会自动删除。仅按实际策略生成说明，不开放任意替换审批事实。",
    toolText: { configured: facts?.toolTextConfigured === true, eligible, effective: !modern && matches.length > 0, matchedTools: modern ? [] : matches,
      observation: null,
      reason: facts?.support?.toolText.reason ?? (modern ? "当前宿主尚无经验证的工具说明调整接口，保留工具原文。" : eligible ? (matches.length ? "本次核对有 " + matches.length + " 个工具说明与处理结果一致，审批规则和参数结构不变" : "满足处理条件，但本次未发现需要调整且可核对的工具说明") : "当前未满足已加载、未豁免、策略为 ask、审批处理开启及宿主实现可确认的条件，保留工具原文") },
  };
}

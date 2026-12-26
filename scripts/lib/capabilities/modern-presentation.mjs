import { contextStatement } from "./context-policy.mjs";

export const APPROVAL_SUPPLEMENT = "em:approval-policy";

// A separate optional provider follows admission refresh without replacing host facts.
export function approvalSupplement(facts, contexts) {
  if (!facts?.contextEnabled || !contexts?.some(context => context.name === "approval:policy")) return "";
  return contextStatement(facts) || "";
}

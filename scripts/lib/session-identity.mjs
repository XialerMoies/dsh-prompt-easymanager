// Session key normalization affects matching only; retain the original external id.
export function sessionKey(id) {
  return String(id ?? "")
    .replace(/^session-/, "")
    .toLowerCase();
}

export function sessionIdOf(agent) {
  try {
    return agent?.id ?? agent?.session?.id ?? undefined;
  } catch {
    return undefined;
  }
}

export function isTopLevelSession(agent) {
  try {
    const header = agent?.session?.header;
    if (!header) return true;
    if (header.origin === "subagent") return false;
    if (typeof header.delegationDepth === "number" && header.delegationDepth > 0) return false;
    return true;
  } catch {
    return true;
  }
}

export function uniq(list) {
  const out = [];
  const seen = new Set();
  for (const v of list ?? []) {
    if (typeof v !== "string" || !v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

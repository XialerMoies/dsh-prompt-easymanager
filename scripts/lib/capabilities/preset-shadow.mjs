// Inspect the host's effective scope chain, never YAML spelling or the creation header.
const PERSONA = ["deployment:persona-prefix", "deployment:persona-suffix"];

export function detectPersonaShadow({ agent, agentPreset = null, sections } = {}) {
  const base = { checked: false, preset: agentPreset, shadowed: false, empty: false, source: "runtime" };
  if (!agent) return { ...base, reason: "no-agent" };
  try {
    const layers = agent.ctx?.systemPrompt?.layers;
    if (typeof layers?.chainLayers !== "function" || !layers.global?.sections) return { ...base, reason: "host-inspection-unavailable" };
    const chain = layers.chainLayers(agent);
    const scoped = PERSONA.filter((name) => chain.some((layer) => layer.sections?.has(name)));
    const visible = Array.isArray(sections) ? scoped.filter((name) => sections.some((s) => s.name === name)) : scoped;
    const rows = Array.isArray(sections) ? sections.filter((s) => visible.includes(s.name)) : [];
    return {
      ...base, checked: true, shadowed: scoped.length > 0, sections: scoped, visibleSections: visible,
      empty: visible.length > 0 && rows.length === visible.length && rows.every((s) => s.text === ""),
      emptyKnown: Array.isArray(sections), reason: scoped.length ? "scoped-persona" : "deployment-persona",
      evidence: scoped.length ? "宿主当前作用域注册了人设段落：" + scoped.join("、") : "宿主当前作用域使用部署人设",
    };
  } catch { return { ...base, reason: "host-inspection-failed" }; }
}

// Read-only projection of a saved preset using the same rules as injection.
import { projectSelection } from "./prompt-selection.mjs";
import { estimateTokens } from "./prompt-library.mjs";
import { sectionProvenance } from "./section-provenance.mjs";

export function estimatePreviewTokens(text) {
  return estimateTokens(typeof text === "string" ? text : "");
}

function asText(value) { return typeof value === "string" ? value : ""; }
function strings(value) { return Array.isArray(value) ? value.filter((x) => typeof x === "string" && x) : []; }

export function buildConfigPreview({ preset, prompts = [], sectionOverrides = {}, nativeSections = null } = {}) {
  const p = preset && typeof preset === "object" ? preset : {};
  const selection = p.selection && typeof p.selection === "object" ? p.selection : {};
  const promptIds = strings(p.prompts);
  const promptById = new Map((Array.isArray(prompts) ? prompts : []).filter(Boolean).map((item) => [item.id, item]));
  const overrides = sectionOverrides && typeof sectionOverrides === "object" ? sectionOverrides : {};
  const listed = strings(selection.listed), excluded = strings(selection.excluded);
  const names = [...new Set([...listed, ...excluded, ...Object.keys(overrides)])];
  const hasNative = Array.isArray(nativeSections);
  const nativeByName = new Map((hasNative ? nativeSections : []).filter((s) => s && typeof s.name === "string").map((s) => [s.name, s]));
  const projectionInput = hasNative
    ? nativeSections
    : names.map((name) => ({ name, text: "" }));
  const selectionForProjection = { ...selection, sections: overrides };
  const projected = projectSelection({ native: projectionInput, selection: selectionForProjection });
  const rows = [], conflicts = [], exclusions = [];
  let tokenTotal = 0;
  let tokenEstimateComplete = hasNative;

  for (const id of promptIds) {
    const item = promptById.get(id);
    if (!item) {
      conflicts.push({ kind: "missing", label: `个人提示词不存在：${id}` });
      rows.push({ kind: "prompt", id, label: id, source: "个人提示词库", status: "unknown", text: "", tokens: 0 });
      tokenEstimateComplete = false;
      continue;
    }
    const text = asText(item.text), disabled = item.mode === "none", tokens = disabled ? 0 : estimatePreviewTokens(text);
    if (!disabled) tokenTotal += tokens;
    rows.push({ kind: "prompt", id, label: item.name || id, source: "个人提示词库", status: disabled ? "disabled" : "selected", text, tokens });
  }

  const controlsText = p.controls?.text && typeof p.controls.text === "object" ? p.controls.text : null;
  if (controlsText) for (const [position, value] of Object.entries(controlsText)) {
    const text = asText(value), enabled = p.controls.enabled !== false, tokens = enabled ? estimatePreviewTokens(text) : 0;
    if (enabled) tokenTotal += tokens;
    rows.push({ kind: "control", id: position, label: "行为增强 · " + position, source: "预设配套正文", status: enabled ? "selected" : "disabled", text, tokens });
  }

  for (const row of projected.plan) {
    const native = nativeByName.get(row.name);
    const nativeText = native ? asText(native.text) : "";
    const source = sectionProvenance(native || { name: row.name }).label;
    if (row.mode === "edited") {
      const text = asText(row.text), tokens = estimatePreviewTokens(text);
      rows.push({ kind: "section", id: "rewrite:" + row.name, label: row.name, source: "系统改写", status: "rewritten", text, tokens });
      tokenTotal += tokens;
    } else if (row.mode === "dropped") {
      rows.push({ kind: "section", id: "native:" + row.name, label: row.name, source, status: "excluded", text: nativeText, tokens: 0 });
    } else if (row.mode === "pending") {
      rows.push({ kind: "section", id: "native:" + row.name, label: row.name, source, status: hasNative ? "selected" : "unknown", text: nativeText, tokens: hasNative ? estimatePreviewTokens(nativeText) : 0 });
      rows.push({ kind: "section", id: "rewrite:" + row.name, label: row.name, source: "已保存改写", status: "pending", text: asText(row.text), tokens: 0, storedTokens: estimatePreviewTokens(row.text) });
      if (hasNative) tokenTotal += estimatePreviewTokens(nativeText);
      else tokenEstimateComplete = false;
    } else if (row.mode === "native") {
      const text = nativeText, tokens = hasNative ? estimatePreviewTokens(text) : 0;
      rows.push({ kind: "section", id: "native:" + row.name, label: row.name, source, status: hasNative ? "selected" : "unknown", text, tokens });
      if (hasNative) tokenTotal += tokens;
      else tokenEstimateComplete = false;
    }
  }

  for (const [name, override] of Object.entries(overrides)) {
    if (listed.includes(name) || rows.some((row) => row.id === "rewrite:" + name) || projected.stale?.some(row => row.name === name)) continue;
    rows.push({ kind: "section", id: "rewrite:" + name, label: name, source: "已保存改写", status: "pending", text: asText(override?.text), tokens: 0, storedTokens: estimatePreviewTokens(override?.text) });
  }

  for (const row of projected.stale || []) {
    rows.push({ kind: "section", id: "stale:" + row.name, label: row.name, source: "已保存改写", status: "stale", text: asText(row.text), tokens: 0 });
    conflicts.push({ kind: "stale", label: `本次未加载，改写已保留：${row.name}` });
  }
  for (const name of listed) {
    if (!overrides[name] && !(selection.sections && selection.sections[name])) {
      conflicts.push({ kind: "missing-rewrite", label: `已启用改写 tag，但没有改写正文：${name}` });
    }
  }
  for (const name of excluded) {
    const rewriteActive = listed.includes(name) && Boolean(overrides[name] || selection.sections?.[name]);
    exclusions.push({ name, label: name, reason: rewriteActive ? "原生段落已排除，改写副本仍启用" : "原生段落已排除" });
  }
  if (!hasNative) {
    if (rows.every((row) => row.kind !== "section")) {
      rows.push({ kind: "section", id: "__native__", label: "DSH 原生段落", source: "DSH 原生段落", status: "unknown", text: "", tokens: 0 });
    }
    conflicts.push({ kind: "unknown", label: "未读取 DSH 原生正文，仅显示预设涉及的段落" });
    tokenEstimateComplete = false;
  }

  return {
    title: "预设内容",
    preset: { id: p.id || null, name: p.name || "未命名预设" },
    rows,
    exclusions,
    conflicts,
    tokenEstimate: tokenTotal,
    tokenEstimateComplete,
    nativeSource: hasNative ? "参考当前会话装配，可能包含其他插件；来源按段名识别。" : "未读取会话段落",
    limitations: [
      "仅展示已保存内容，不代表实际请求。原生正文参考当前打开的会话。",
      ...(!hasNative ? ["原生正文未读取，内容和 token 估算不完整。"] : []),
    ],
  };
}

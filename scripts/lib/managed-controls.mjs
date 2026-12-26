import { randomUUID } from "node:crypto";
import { editorRevision, promptRevision } from "./editor-revision.mjs";
import { controlOptions, generatedBodies, validateControls, supportsControls, CONTROL_VERSION, GENERATOR_VERSION } from "./preset-controls.mjs";

export function controlsView(preset, library) {
  const controls = preset?.controls ?? null;
  let supported = false;
  try { if (controls) { validateControls(controls); supported = supportsControls(controls); } } catch { /* Damaged metadata must not prevent ordinary prompt management. */ }
  const bindings = supported ? controls.bindings : {};
  const records = Object.entries(bindings).map(([position, ref]) => ({ position, id: ref.id, revision: promptRevision(library, ref.id), selected: (preset?.prompts || []).includes(ref.id) }));
  const revision = editorRevision({ controls, records });
  const text = { head: "", tail: "" };
  const selected = records.filter((record) => record.selected).length;
  const enabled = records.length ? selected > 0 : controls?.enabled !== false;
  const base = { revision, text, generatorVersion: GENERATOR_VERSION, enabled, partial: selected > 0 && selected < records.length, status: controls ? "custom" : "none", options: controlOptions() };
  if (!controls) return base;
  if (!supported) return { ...base, status: "unknown", reason: "设置版本暂不支持或元数据不完整，正文会保留；请在提示词库中编辑，不会自动重新生成。" };
  const expected = generatedBodies(controls.options);
  let generated = controls.mode === "generated" && controls.generatorVersion === GENERATOR_VERSION;
  for (const position of ["head", "tail"]) {
    const ref = bindings[position];
    let prompt;
    try { if (ref) prompt = library.portable(ref.id); } catch { /* Missing bodies remain visible as custom. */ }
    text[position] = prompt?.text || "";
    if (ref && (!prompt || prompt.mode !== "append" || prompt.position !== position || editorRevision(prompt.text) !== ref.hash)) generated = false;
    if (text[position] !== expected[position]) generated = false;
  }
  return { ...base, options: controlOptions(controls.options), status: generated ? "generated" : "custom",
    reason: generated ? null : controls.generatorVersion !== GENERATOR_VERSION
      ? "使用旧版工作约定，正文保持不变；如需新版规则，请先对比正文，再恢复生成并保存。"
      : "正文或位置已自定义。选项不会自动覆盖，恢复生成前请先对比。" };
}

// Every changed body gets a fresh ID. Saving one preset never overwrites shared text.
export function planControls(draft, source, prompts, library, name, presets = {}) {
  const view = controlsView(source, library);
  if (!draft || draft.version !== CONTROL_VERSION || draft.generatorVersion !== GENERATOR_VERSION || view.status === "unknown") throw new Error("当前设置版本不支持修改，原正文未变更");
  if (draft.expectedRevision !== view.revision) {
    const error = new Error("关联正文已被其他页面或程序修改，本次未保存。草稿已保留，请重新读取并核对。");
    error.status = 409; throw error;
  }
  const options = controlOptions(draft.options);
  if (draft.enabled != null && typeof draft.enabled !== "boolean") throw new Error("常用设置使用状态必须是布尔值");
  const enabled = draft.enabled ?? view.enabled;
  if (!["generated", "custom"].includes(draft.mode)) throw new Error("正文生成方式不正确");
  const text = draft.mode === "generated" ? generatedBodies(options) : draft.text;
  if (!text || ["head", "tail"].some((key) => typeof text[key] !== "string" || text[key].length > 100000 || text[key].includes("\0"))) throw new Error("自定义正文格式不正确");
  const old = source?.controls?.bindings || {}, bindings = {}, writes = [];
  const oldIds = new Set(Object.values(old).map((ref) => ref.id));
  const ids = prompts.filter((id) => !oldIds.has(id));
  const reserved = new Set([...library.raw().map((p) => p.id.toLowerCase()), ...Object.values(presets).flatMap((p) => p.prompts).map((id) => id.toLowerCase())]);
  for (const position of ["head", "tail"]) {
    if (!text[position].trim()) continue;
    let prompt;
    try { if (old[position]) prompt = library.portable(old[position].id); } catch { /* Regeneration may restore a deleted body. */ }
    let id;
    if (prompt && prompt.text === text[position] && prompt.mode === "append" && prompt.position === position) id = prompt.id;
    else {
      do { id = "em-settings-" + position + "-" + randomUUID().slice(0, 8); } while (reserved.has(id.toLowerCase()));
      reserved.add(id.toLowerCase());
      writes.push({ id, name: name.slice(0, 160) + (position === "head" ? " · 工作与表达" : " · 交付核对"), description: "由预设常用设置保存；可在提示词库独立编辑。", category: "identity", mode: "append", order: 20, position, text: text[position] });
    }
    if (enabled) ids.push(id);
    bindings[position] = { id, hash: editorRevision(text[position]) };
  }
  return { writes, prompts: [...new Set(ids)], controls: { version: CONTROL_VERSION, generatorVersion: GENERATOR_VERSION, enabled, mode: draft.mode, options, bindings } };
}

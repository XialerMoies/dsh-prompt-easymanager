import { presetForSession } from "../presets.mjs";
import { editorRevision } from "../editor-revision.mjs";
import { sectionSnapshot, compareRequestSections, savedConfigurationRevision } from "../request-evidence.mjs";

// Inspect only the explicitly selected session. No model request or history edit.
export async function handleReview(request, url, { STATE_PATH, injector, readState, libraryOf, ctx, jsonOf, publicDiag, requestEvidence }) {
  if (url.pathname !== STATE_PATH || !url.searchParams.has("review") || request.method !== "GET") return null;
  function optionalService(name) {
    try { return typeof ctx?.get === "function" ? ctx.get(name) : ctx?.[name]; } catch { return undefined; }
  }
  const sessionStore = optionalService("sessions"), titles = optionalService("sessionTitle");
  const sessions = (injector.explain?.() ?? []).filter((s) => s.agentLive && s.topLevel !== false).map((s) => {
    let session, title;
    try { session = sessionStore?.get?.(s.sessionId); title = session && titles?.get?.(session)?.title; } catch { /* A closed session must not prevent listing the remaining sessions. */ }
    return { id: s.sessionId, name: title || "新会话", createdAt: session?.header?.createdAt ?? null };
  });
  const state = readState();
  const snapshot = editorRevision({ global: state.global, assignments: state.assignments, presets: state.presets, sectionOverrides: state.sectionOverrides });
  const sessionId = url.searchParams.get("session") || "";
  const base = { ok: true, sessions, checkedAt: new Date().toISOString(), sessionId: sessionId || null,
    global: state.global, version: publicDiag?.().version ?? null,
    note: "核对当前保存内容的实际装配；不发送模型消息，不代表模型输出效果。" };
  if (!sessionId) return jsonOf({ ...base, status: "unverified", reason: "选择一个会话后核对实际使用情况。", rows: [] });
  const configurationSession = injector.configurationSessionOf?.(sessionId);
  const configurationId = configurationSession ?? sessionId;
  const configurationState = configurationSession === null ? { ...state, assignments: { ...state.assignments, [sessionId]: null } } : state;
  const effective = presetForSession({ sessionId: configurationId, assignments: configurationState.assignments, global: state.global, presets: state.presets });
  const inherited = injector.explainOne?.(sessionId)?.source === "inherited";
  const guidance = [];
  if (!effective.id) {
    const explicitNative = state.assignments?.[configurationId] === null;
    guidance.push({
      reason: configurationSession === null ? "尚未解析到可用的父会话配置，未回落全局预设。"
        : inherited ? explicitNative ? "父会话已选择 DSH 默认提示词，子代理同步停用预设。" : "父会话当前没有启用预设。"
        : explicitNative ? "此会话已单独选择原生系统提示词。" : state.global?.enabled !== true ? "全局注入已关闭，此会话也没有单独指定预设。" : "全局没有可用的预设，此会话也没有单独指定预设。",
      action: configurationSession === null ? "检查父会话关系后重新核对。" : inherited ? "在父会话应用预设后重新核对。"
        : explicitNative ? "在下方改为跟随全局，或通过「保存并应用」指定此会话。" : "通过「保存并应用」选择全局或指定此会话。",
    });
  }
  const requestedId = url.searchParams.get("preset");
  if (requestedId && requestedId !== effective.id) {
    const requested = state.presets?.[requestedId];
    guidance.push({ reason: requested ? "对比的「" + requested.name + "」未用于此会话。" : "对比的预设已不存在。",
      action: requested ? inherited ? "在预设页应用到父会话。" : "在预设页应用到此会话。" : "重新读取预设列表。" });
  }
  const library = libraryOf(ctx);
  library.reload();
  const prompts = (effective?.preset?.prompts ?? []).map((id) => ({ id, prompt: library.resolve(id) }));
  const promptSnapshot = editorRevision(prompts);
  const configurationRevision = savedConfigurationRevision(configurationState, library, configurationId);
  const actual = await injector.inspectPrompt(sessionId);
  const evidence = requestEvidence?.inspect(sessionId) ?? { status: "unobserved", note: "本进程尚未观察到调用。" };
  const selected = { presetId: effective?.id ?? null, presetName: effective?.preset?.name ?? "系统提示词（原生）",
    source: inherited ? "inherited" : effective.source,
    configurationSession: configurationSession ?? null, guidance, evidence: {
      assembly: { status: actual.outcome === "ok" ? "observed" : "unobserved", source: "systemPrompt.assemble", note: "当前保存内容的装配候选；未发送，不保证等于下一次请求。" },
      request: evidence,
      reply: evidence.reply ?? { status: "unobserved", text: "" },
      adherence: { status: "unverified", note: "模型遵循：未验证。" },
      comparison: compareRequestSections(actual.outcome === "ok" ? actual.sectionSnapshot ?? sectionSnapshot(actual.sections) : null, evidence),
      savedConfig: !evidence.id ? { status: "unobserved", note: "尚无调用记录" }
        : !evidence.configurationRevision ? { status: "unknown", note: "此调用未记录配置版本" }
        : evidence.configurationRevision === configurationRevision ? { status: "unchanged", note: "调用时配置与当前一致" }
        : { status: "changed", note: "调用时配置与当前不同，待下次调用核对" },
      update: actual.update ?? null,
    } };
  if (evidence.id && actual.update?.provider && actual.update?.model &&
    (evidence.provider !== actual.update.provider || evidence.model !== actual.update.model)) {
    selected.evidence.comparison = { status: "different-model", note: "模型已切换，当前模型尚无对应调用记录。" };
  }
  if (actual.outcome !== "ok") return jsonOf({ ...base, ...selected, status: "unverified", reason: actual.reason, rows: [] });
  library.reload();
  const now = readState();
  if (configurationSession !== injector.configurationSessionOf?.(sessionId) ||
    snapshot !== editorRevision({ global: now.global, assignments: now.assignments, presets: now.presets, sectionOverrides: now.sectionOverrides }) ||
    promptSnapshot !== editorRevision(prompts.map(({ id }) => ({ id, prompt: library.resolve(id) })))) {
    selected.evidence.assembly.status = "unobserved";
    selected.evidence.comparison = { status: "unknown", note: "核对期间内容发生变化，请重新核对。" };
    selected.evidence.savedConfig = { status: "unknown", note: "核对期间配置变化，请重新核对" };
    return jsonOf({ ...base, ...selected, status: "unverified", reason: "核对期间保存内容发生变化，请重新核对。", rows: [] });
  }
  const sections = actual.sections;
  const framing = Object.fromEntries(["head", "tail"].map((position) => [position, prompts.map(({ prompt }) => prompt)
    .filter((p) => p?.position === position && p.mode !== "none" && p.text?.trim()).map((p) => p.text).join("\n\n")]));
  const rows = prompts.map(({ id, prompt }) => {
    const name = prompt?.position === "head" || prompt?.position === "tail" ? "em:" + prompt.position : prompt?.sectionName;
    const text = sections.find((s) => s.name === name)?.text;
    const matches = typeof text === "string" && !!prompt?.text?.trim() && text === (prompt.position === "head" || prompt.position === "tail" ? framing[prompt.position] : prompt.text);
    return { id, name: prompt?.name || id, kind: "prompt", status: !prompt ? "missing" : prompt.mode === "none" ? "disabled" : !prompt.text?.trim() ? "empty" : actual.mode?.supported === false ? "unsupported" : matches ? "applied" : "unapplied" };
  });
  const selection = effective?.preset?.selection;
  for (const name of selection?.listed ?? []) {
    const saved = state.sectionOverrides?.[name];
    const found = sections.find((s) => s.name === name);
    rows.push({ id: name, name, kind: "rewrite", status: !saved ? "missing" : actual.mode?.supported === false ? "unsupported" : found?.text === saved.text ? "applied" : "unapplied" });
  }
  for (const name of (selection?.excluded ?? []).filter((name) => !(selection?.listed ?? []).includes(name))) rows.push({ id: "exclude:" + name, name, kind: "exclude",
    status: actual.mode?.supported === false ? "unsupported" : sections.some((s) => s.name === name && s.text) ? "unapplied" : "applied" });
  for (const row of rows) {
    if (row.status === "applied") continue;
    if (row.status === "missing") {
      row.reason = "已选用，但保存的正文不存在。";
      row.action = "在提示词库恢复正文，或在预设中取消选用。";
    } else if (row.status === "disabled") {
      row.reason = "此提示词的模式为「不注入」。";
      row.action = "在提示词库编辑此条的模式。";
    } else if (row.status === "empty") {
      row.reason = "已选用，但正文为空。";
      row.action = "在提示词库补充正文。";
    } else if (row.status === "unsupported") {
      row.reason = actual.mode.reason || "当前会话模式不支持此项修改。";
      row.action = "检查会话的完整系统提示词设置；保存内容仍会保留。";
    } else {
      row.reason = row.kind === "rewrite" && !sections.some((s) => s.name === row.id)
        ? "本次装配没有这个原生段落。" : row.kind === "exclude" ? "原生段落仍在装配中。" : "当前装配与保存的正文不一致。";
      row.action = "重新核对；若仍不一致，检查会话模式及其他插件是否修改了同一段落。";
    }
  }
  // Unselected content is informational and never counts as an assembly failure.
  const inactive = [], seen = new Set();
  const bound = Object.values(effective.preset?.controls?.bindings ?? {}).filter((ref) => typeof ref?.id === "string");
  const settingsOff = bound.length > 0 && !bound.some((ref) => (effective.preset?.prompts ?? []).includes(ref.id));
  for (const ref of bound) {
    if (seen.has(ref.id) || (effective.preset?.prompts ?? []).includes(ref.id)) continue;
    seen.add(ref.id);
    inactive.push({ id: ref.id, name: library.resolve(ref.id)?.name || ref.id, kind: "prompt", status: "unselected",
      reason: settingsOff ? "此预设未启用常用设置正文。" : "此配套正文未在预设中选用。",
      action: "在预设的常用设置中启用，或在「选择提示词」中选用此条并保存。" });
  }
  if (effective.preset) for (const [name, saved] of Object.entries(state.sectionOverrides ?? {})) {
    if (saved.action !== "replace" || (selection?.listed ?? []).includes(name)) continue;
    inactive.push({ id: name, name, kind: "rewrite", status: "unselected", reason: "改写已保存，此预设未选用。", action: "在预设的「选择提示词」中选用对应改写并保存。" });
  }
  const active = rows.filter((r) => r.status !== "disabled");
  const applied = active.filter((r) => r.status === "applied").length;
  return jsonOf({ ...base, ...selected, mode: actual.mode, rows, inactive, counts: { total: active.length, applied },
    status: !active.length ? "native" : applied === active.length ? "applied" : applied ? "partial" : "unapplied",
    reason: actual.mode?.supported === false ? actual.mode.reason : null });
}

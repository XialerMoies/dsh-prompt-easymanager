import { withStatePersistence } from "./persistence.mjs";
import { planPresetImport, commitPresetImport, validateImportStorage } from "../preset-import.mjs";
import { presetTemplate } from "../prompt-templates.mjs";
import { presetRevision, editConflict, editorRevision } from "../editor-revision.mjs";
import { controlsView, planControls } from "../managed-controls.mjs";
import { generatedBodies, controlOptions, supportsControls, CONTROL_VERSION, GENERATOR_VERSION } from "../preset-controls.mjs";
import { buildConfigPreview } from "../config-preview.mjs";

// Preset CRUD and application to the global or session scope.
async function handlePresetsRequest(request, url, deps) {
  const {
    ctx,
    PRESETS_PATH,
    readState,
    writeState,
    syncInjector,
    libraryOf,
    diag,
    jsonOf,
    presetId,
    presetSignature,
    presetLabel,
    summarizePreset,
    presetForSession,
    capturePreset,
    selectionFromSectionsInput,
    normalizeSelection,
    isEmptySelection,
    storeOf,
    serializePresetBundle,
    parsePresetBundle,
    dshVersion,
  } = deps;
  if (url.pathname !== PRESETS_PATH) return null;
  // Preset CRUD and application to the global or session scope.
  const sessionId = url.searchParams.get("session") ?? undefined;
  const hasSession = typeof sessionId === "string" && sessionId.length > 0;

  if (request.method === "GET" && url.searchParams.has("template")) {
    const template = presetTemplate(url.searchParams.get("template"));
    if (!template) return jsonOf({ error: "没有这个模板" }, 404);
    const templateId = url.searchParams.get("template");
    if (["base", "delivery", "identity"].includes(templateId)) {
      const options = controlOptions(templateId === "identity" ? { concise: true, reduceIntro: true } : { proactive: true, resultFirst: true, resolveObstacles: true, continuity: true, verify: true, concise: true, extra: "待确认的信息可标为 {{待确认事项}}，确认后及时更新。" });
      const text = generatedBodies(options), bindings = {};
      template.prompts = template.prompts.filter((p) => text[p.position]).map((p) => {
        bindings[p.position] = { id: p.id, hash: editorRevision(text[p.position]) };
        return { ...p, text: text[p.position] };
      });
      template.preset.controls = { version: CONTROL_VERSION, generatorVersion: GENERATOR_VERSION, mode: "generated", options, bindings };
    }
    template.preset.prompts = template.prompts.map((p) => p.id);
    return jsonOf({ markdown: serializePresetBundle({ ...template, dshVersion: dshVersion?.() }) });
  }

  if (request.method === "GET" && url.searchParams.get("export") === "1") {
    const id = url.searchParams.get("id") || "";
    const state = readState();
    const preset = Object.hasOwn(state.presets, id) ? state.presets[id] : null;
    if (!preset) return jsonOf({ error: "没有这条预设" }, 404);
    const library = libraryOf(ctx);
    library.reload();
    let prompts;
    const exportPreset = !url.searchParams.has("compat") && supportsControls(preset.controls)
      ? { ...preset, controls: { ...preset.controls, enabled: controlsView(preset, library).enabled,
        bindings: Object.fromEntries(Object.entries(preset.controls.bindings).map(([position, ref]) => [position, { ...ref, selected: (preset.prompts || []).includes(ref.id) }])) } } : preset;
    const bound = !url.searchParams.has("compat") && supportsControls(exportPreset.controls)
      ? Object.values(exportPreset.controls.bindings).map((ref) => ref.id) : [];
    try { prompts = [...new Set([...(preset.prompts || []), ...bound])].map((pid) => library.portable(pid)); }
    catch (error) { return jsonOf({ error: error.message }, 409); }
    const listed = new Set(preset.selection?.listed ?? []);
    const sectionOverrides = Object.fromEntries(
      Object.entries(state.sectionOverrides ?? {}).filter(([name]) => listed.has(name)),
    );
    let markdown;
    try { markdown = serializePresetBundle({ preset: url.searchParams.has("compat") ? { ...preset, controls: undefined } : exportPreset, prompts, sectionOverrides, dshVersion: dshVersion?.() }); }
    catch (error) { return jsonOf({ error: error.message }, 400); }
    return new Response(markdown, { headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": `attachment; filename="${encodeURIComponent(preset.name || "preset")}.md"`, "cache-control": "no-store" } });
  }

  const presetList = (s) =>
    Object.entries(s.presets)
      .map(([id, p]) => ({
        id,
        revision: presetRevision(p),
        name: p.name,
        prompts: p.prompts,
        ...(p.controls ? { controls: p.controls } : {}),
        controlsView: controlsView(p, libraryOf(ctx)),
        sections: p.selection?.sections ?? {},
        selection: p.selection,
signature: presetSignature(p),
        createdAt: p.createdAt,
        note: p.note,
        summary: summarizePreset(p),
        label: presetLabel(p),
        isNative: !p.controls && p.prompts.length === 0 &&
          Object.keys(p.selection?.sections ?? {}).length === 0 &&
          (p.selection?.listed ?? []).length === 0 &&
          (p.selection?.excluded ?? []).length === 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

  if (request.method === "GET") {
    const s = readState();
    libraryOf(ctx).reload();
    return jsonOf({
      presets: presetList(s),
      emptyControls: controlsView(null, libraryOf(ctx)),
      basePreset: (() => {
        const options = controlOptions({ proactive: true, resultFirst: true, resolveObstacles: true, continuity: true, verify: true, concise: true, extra: "待确认的信息可标为 {{待确认事项}}，确认后及时更新。" });
        return { name: presetTemplate("base").preset.name, prompts: [], selection: normalizeSelection(null),
          controls: { version: CONTROL_VERSION, generatorVersion: GENERATOR_VERSION, enabled: true, mode: "generated", options,
            text: generatedBodies(options), expectedRevision: controlsView(null, libraryOf(ctx)).revision } };
      })(),
      global: s.global,
      assignments: s.assignments,
      session: hasSession
        ? {
            sessionId,
            presetId: Object.prototype.hasOwnProperty.call(s.assignments, sessionId)
              ? s.assignments[sessionId]
              : undefined,
          }
        : null,
      effective: hasSession
        ? (() => {
            const found = presetForSession({
              sessionId,
              assignments: s.assignments,
              global: s.global,
              presets: s.presets,
            });
            return found?.preset
              ? {
                  ...found,
                  signature: presetSignature(found.preset),
                  preset: {
                    ...found.preset,
                    signature: presetSignature(found.preset),
                    label: presetLabel(found.preset),
                  },
                }
              : found;
          })()
        : null,
    });
  }

  if (request.method === "POST") {
    let body;
    try {
      body = await request.json();
    } catch {
      diag.lastPresets = "bad-json";
      return jsonOf({ error: "请求体不是合法 JSON" }, 400);
    }
    const action = typeof body?.action === "string" ? body.action : "";
    if (action === "config-preview") {
      const id = typeof body.id === "string" ? body.id : "";
      const state = readState();
      const preset = Object.hasOwn(state.presets, id) ? state.presets[id] : null;
      if (!preset) return jsonOf({ error: "没有这条预设" }, 404);
      const library = libraryOf(ctx);
      library.reload();
      const prompts = (preset.prompts || []).map((pid) => {
        const item = library.resolve(pid);
        return item ? { id: item.id, name: item.name, mode: item.mode, text: item.text } : { id: pid };
      });
      let nativeSections = null;
      try {
        const native = await deps.injector?.listSections?.();
        if (native?.outcome === "ok" && Array.isArray(native.sections)) nativeSections = native.sections;
      } catch {}
      return jsonOf({ ok: true, preview: buildConfigPreview({ preset: { ...preset, id }, prompts, sectionOverrides: state.sectionOverrides || {}, nativeSections }) });
    }

    if (action === "controls-preview") {
      try { return jsonOf({ ok: true, text: generatedBodies(body.options) }); }
      catch (error) { return jsonOf({ error: error.message }, 400); }
    }

    if (action === "import-preview" || action === "import-commit") {
      try {
        const bundle = parsePresetBundle(body.markdown);
        const state = readState();
        const library = libraryOf(ctx);
        validateImportStorage(deps.transferPaths, library);
        const plan = planPresetImport(bundle, state, library, { name: body.name, choices: body.choices });
        const preview = plan.preview;
        const host = dshVersion?.();
        if (host && bundle.dshVersion && host !== bundle.dshVersion) preview.warnings.push(`文件记录的 DSH 为 ${bundle.dshVersion}，当前为 ${host}；请核对段落 tag。`);
        if (action === "import-preview") return jsonOf({ ok: true, preview });
        if (!body.revision || body.revision !== preview.revision) return jsonOf({ ok: false, outcome: "preview-stale", error: "本地内容或文件已变化，请重新预览并确认。", preview }, 409);
        if (body.planToken !== preview.planToken) return jsonOf({ ok: false, outcome: "preview-stale", error: "导入选项已变化，请更新预览后重新确认。", preview }, 409);
        if (preview.requiresAcknowledgement && body.acknowledgeSharedChanges !== true) return jsonOf({ ok: false, error: "请先核对共享正文变化和受影响的预设，再确认导入。" }, 400);
        const preset = capturePreset({ name: preview.name, prompts: plan.promptIds, selection: plan.selection, note: bundle.preset.note || "", ...(plan.controls ? { controls: plan.controls } : {}) });
        const id = presetId(preview.name, [...Object.keys(state.presets), "__proto__", "constructor", "prototype"]);
        const committed = commitPresetImport(plan, {
          paths: deps.transferPaths, store: storeOf(ctx), library,
          commit: () => {
            const written = writeState({ presets: { ...state.presets, [id]: preset }, sectionOverrides: { ...state.sectionOverrides, ...plan.sectionWrites } }, { strict: true });
            if (written?.ok === false) throw new Error(written.error || "写入预设失败");
          },
        });
        if (!committed.ok) return jsonOf({ ...committed, outcome: "import-failed", error: committed.error + (committed.rolledBack ? "；本次改动已撤销。" : "；恢复未完成，请保留恢复资料并处理。") }, 500);
        let warning = committed.cleanupWarning;
        try { syncInjector(ctx); } catch { warning = "导入已保存，但刷新运行状态失败，请重新读取或重启 DSH。"; }
        diag.lastPresets = `import:${id}`;
        return jsonOf({ ok: true, id, name: preview.name, result: plan.result, warning, applied: { prompts: plan.writes.length, rewrites: Object.keys(plan.sectionWrites).length } });
      } catch (error) {
        return jsonOf({ ok: false, error: error.message }, 400);
      }
    }

    const readContent = () => {
      const out = {};
      const tagSelection = (raw) => {
        const selection = normalizeSelection(raw);
        return { ...selection, sections: {} };
      };
      if ("prompts" in (body ?? {})) {
        const prompts = Array.isArray(body.prompts) ? body.prompts : [];
        const unknown = prompts.filter((x) => typeof x !== "string" || !libraryOf(ctx).has(x));
        if (unknown.length > 0) return { error: `提示词库里没有：${unknown.join("、")}` };
        out.prompts = prompts;
      }
      if ("sections" in (body ?? {})) {
        out.selection = tagSelection(
          body.sections && typeof body.sections === "object" && !Array.isArray(body.sections)
            ? selectionFromSectionsInput(body.sections)
            : normalizeSelection(null),
        );
      }
      if ("selection" in (body ?? {})) {
        out.selection = tagSelection(body.selection);
      }
      return out;
    };

    const emptySelectionProblem = (content) => {
      if (content.prompts?.length) return null;
      const available = Array.isArray(body?.availableNative) ? body.availableNative : [];
      if (available.length === 0) return null; // 不知道 → 不拦
      const raw = body?.selection && typeof body.selection === "object" ? body.selection : {};
      const sel = {
        listed: Array.isArray(raw.listed) ? raw.listed : [],
        excluded: Array.isArray(raw.excluded) ? raw.excluded : [],
        sections: { ...(raw.sections && typeof raw.sections === "object" ? raw.sections : {}) },
      };
      if (content.selection) {
        sel.listed = content.selection.listed;
        sel.excluded = content.selection.excluded;
        sel.sections = content.selection.sections;
      }
      return isEmptySelection({ selection: sel, availableNative: available })
        ? "这张清单里一段都不会进系统提示词 —— 至少勾一段原生段落，或者挂一条自己的提示词。"
        : null;
    };

    // Managed settings and their ordinary library bodies form one recoverable save.
    if (["save", "update"].includes(action) && (body.controls || body.controlsSource)) {
      try {
        const library = libraryOf(ctx);
        validateImportStorage(deps.transferPaths, library);
        const state = readState();
        const sourceId = action === "update" ? body.id : body.controlsSource;
        const source = sourceId && Object.hasOwn(state.presets, sourceId) ? state.presets[sourceId] : null;
        if (sourceId && !source) return jsonOf({ error: "来源预设已不存在，草稿已保留，请重新读取。" }, 409);
        const conflict = sourceId ? editConflict({ expectedRevision: action === "update" ? body.expectedRevision : body.sourceRevision }, presetRevision(source)) : null;
        if (conflict) return jsonOf(conflict, 409);
        const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : action === "update" ? source?.name : "";
        if (!name || name.length > 200 || /[\r\n\0]/.test(name)) throw new Error("请输入有效的预设名称（最多 200 字符，不能换行）");
        const content = readContent();
        if (content.error) throw new Error(content.error);
        const plan = body.controls ? planControls(body.controls, source, content.prompts ?? source?.prompts ?? [], library, name, state.presets)
          : { writes: [], prompts: content.prompts ?? source?.prompts ?? [], controls: source?.controls };
        if (!body.controls && body.sourceControlsRevision !== controlsView(source, library).revision) return jsonOf({ error: "来源正文已变化，草稿已保留，请重新读取。" }, 409);
        const empty = emptySelectionProblem({ ...content, prompts: plan.prompts });
        if (empty) throw new Error(empty);
        const id = presetId(name, Object.keys(state.presets).filter((id) => action !== "update" || id !== sourceId));
        const preset = capturePreset({ name, prompts: plan.prompts, selection: content.selection ?? source?.selection, note: body.note ?? source?.note ?? "", ...(plan.controls ? { controls: plan.controls } : {}) });
        const presets = { ...state.presets };
        if (action === "update") delete presets[sourceId];
        presets[id] = preset;
        const patch = { presets };
        if (action === "update" && id !== sourceId) {
          if (state.global.presetId === sourceId) patch.global = { ...state.global, presetId: id };
          patch.assignments = Object.fromEntries(Object.entries(state.assignments).map(([sid, pid]) => [sid, pid === sourceId ? id : pid]));
        }
        const result = commitPresetImport(plan, { paths: deps.transferPaths, store: storeOf(ctx), library, commit: () => {
          const written = writeState(patch, { strict: true });
          if (written?.ok === false) throw new Error(written.error || "写入预设失败");
        } });
        if (!result.ok) return jsonOf({ ...result, error: result.error + (result.rolledBack ? "；本次改动已撤销。" : "；恢复未完成，请保留恢复资料。") }, 500);
        let warning = result.cleanupWarning;
        try { syncInjector(ctx); } catch { warning = "已保存，运行状态刷新失败，请重新读取或重启 DSH。"; }
        return jsonOf({ ok: true, id, name, warning });
      } catch (error) { return jsonOf({ ok: false, error: error.message }, error.status || 400); }
    }

    if (action === "save") {
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      if (!name) {
        diag.lastPresets = "missing-name";
        return jsonOf({ error: "缺少预设名字" }, 400);
      }
      const content = readContent();
      if (content.error) {
        diag.lastPresets = "unknown-prompt";
        return jsonOf({ error: content.error }, 400);
      }
      {
        const empty = emptySelectionProblem(content);
        if (empty) {
          diag.lastPresets = "empty-selection";
          return jsonOf({ ok: false, outcome: "empty-selection", error: empty }, 400);
        }
      }
      const s = readState();
      const id = presetId(name, Object.keys(s.presets));
      const preset = capturePreset({
        name,
        prompts: content.prompts ?? [],
        selection: content.selection,
        note: typeof body?.note === "string" ? body.note : "",
      });
      writeState({ presets: { ...s.presets, [id]: preset } });
      diag.lastPresets = `save:${id}`;
      return jsonOf({ ok: true, id, preset: { ...preset, sections: {} } });
    }

    if (action === "update") {
      const id = typeof body?.id === "string" ? body.id : "";
      const s = readState();
      const preset = s.presets[id];
      const conflict = editConflict(body, presetRevision(preset));
      if (conflict) return jsonOf(conflict, 409);
      if (!preset) {
        diag.lastPresets = "unknown-preset";
        return jsonOf({ error: `没有这条预设：${id}`, known: Object.keys(s.presets) }, 404);
      }
      const content = readContent();
      if (content.error) {
        diag.lastPresets = "unknown-prompt";
        return jsonOf({ error: content.error }, 400);
      }
      if ("sections" in (body ?? {}) || "selection" in (body ?? {})) {
        const empty = emptySelectionProblem(content);
        if (empty) {
          diag.lastPresets = "empty-selection";
          return jsonOf({ ok: false, outcome: "empty-selection", error: empty }, 400);
        }
      }
      const name =
        typeof body?.name === "string" && body.name.trim() ? body.name.trim() : preset.name;
      const nextId = presetId(name, Object.keys(s.presets).filter((x) => x !== id));
      const nextPresets = { ...s.presets };
      delete nextPresets[id];
      nextPresets[nextId] = {
        ...preset,
        name,
        prompts: content.prompts ?? preset.prompts,
        selection: content.selection ?? preset.selection,
      };
      const patch = { presets: nextPresets };
      if (nextId !== id) {
        if (s.global.presetId === id) patch.global = { ...s.global, presetId: nextId };
        const nextAssign = {};
        let touched = false;
        for (const [sid, v] of Object.entries(s.assignments)) {
          if (v === id) {
            nextAssign[sid] = nextId;
            touched = true;
          } else nextAssign[sid] = v;
        }
        if (touched) patch.assignments = nextAssign;
      }
      writeState(patch);
      syncInjector(ctx);
      diag.lastPresets = `update:${id}->${nextId}`;
      return jsonOf({ ok: true, id: nextId, oldId: id, name });
    }

    if (action === "delete") {
      const id = typeof body?.id === "string" ? body.id : "";
      const s = readState();
      const conflict = editConflict(body, presetRevision(s.presets[id]));
      if (conflict) return jsonOf(conflict, 409);
      if (!s.presets[id]) {
        diag.lastPresets = "unknown-preset";
        return jsonOf({ error: `没有这条预设：${id}`, known: Object.keys(s.presets) }, 404);
      }
      const nextPresets = { ...s.presets };
      delete nextPresets[id];
      const patch = { presets: nextPresets };
      if (s.global.presetId === id) patch.global = { ...s.global, presetId: null };
      const nextAssign = {};
      let touched = false;
      for (const [sid, v] of Object.entries(s.assignments)) {
        if (v === id) touched = true;
        else nextAssign[sid] = v;
      }
      if (touched) patch.assignments = nextAssign;
      writeState(patch);
      syncInjector(ctx);
      diag.lastPresets = `delete:${id}`;
      return jsonOf({ ok: true, id });
    }

    if (action === "apply") {
      const id = typeof body?.id === "string" ? body.id : "";
      const s = readState();
      const preset = s.presets[id];
      if (!preset) {
        diag.lastPresets = "unknown-preset";
        return jsonOf({ error: `没有这条预设：${id}`, known: Object.keys(s.presets) }, 404);
      }
      const target = body?.target === "session" ? "session" : "global";
      if (target === "session" && !hasSession) {
        diag.lastPresets = "missing-session";
        return jsonOf({ error: "挂到会话上必须带 ?session=<sessionId>" }, 400);
      }
      if (target === "global") {
        writeState({
          global: { ...s.global, presetId: id, enabled: true },
        });
      } else {
        writeState({ assignments: { ...s.assignments, [sessionId]: id } });
      }
      syncInjector(ctx);
      diag.lastPresets = `apply:${target}:${id}`;
      return jsonOf({
        ok: true,
        id,
        name: preset.name,
        target,
        label: presetLabel(preset),
        applied: {
          prompts: preset.prompts.length,
          sections: Object.keys(preset.selection?.sections ?? {}).length,
          signature: presetSignature(preset),
        },
      });
    }

    diag.lastPresets = "bad-action";
    return jsonOf(
      {
        error: `action 必须是 save / update / delete / apply / import-preview / import-commit，收到 ${JSON.stringify(action)}`,
      },
      400,
    );
  }

  return null;
}


export const handlePresets = withStatePersistence(handlePresetsRequest);

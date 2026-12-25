// Persist shared prompt bodies separately from preset tag selections. Partial writes merge with disk.
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, unlinkSync } from "node:fs";
import { join, dirname } from "node:path";
import { checkedWrite } from "./routes/persistence.mjs";
import { withDataLockSync, dataLockContext } from "./data-lock.mjs";
import { editorRevision } from "./editor-revision.mjs";
import { normalizeOverrides } from "./section-overrides.mjs";
import {
  presetId,
  normalizePresets,
  capturePreset,
  normalizePreset,
  matchPreset,
  normalizeGlobal,
  presetForSession,
} from "./presets.mjs";
import { selectionFromSectionsInput } from "./state-helpers.mjs";
import { normalizeSelection } from "./prompt-selection.mjs";
import { normalizeCapabilitiesState } from "./capabilities/state.mjs";
export function createStateStore({ stateFile: STATE_FILE, legacyStateFile: LEGACY_STATE_FILE }) {
  let legacyNoticeDone = false;
  let observed;
  const observations = new WeakMap();
  function observe(revision) {
    const lease = dataLockContext(STATE_FILE);
    if (lease?.active) observations.set(lease, revision);
    else observed = revision;
  }
  const diskRevision = () => existsSync(stateFilePath()) ? editorRevision(readFileSync(stateFilePath(), "utf8")) : null;

  const NONE_SENTINEL = "none";

  const DEFAULT_PRESET_NAME = "系统提示词（原生）";

  function stateFilePath() {
    try {
      if (existsSync(STATE_FILE)) return STATE_FILE;
      if (LEGACY_STATE_FILE && existsSync(LEGACY_STATE_FILE)) {
        if (!legacyNoticeDone) {
          legacyNoticeDone = true;
          try {
            console.info(
              "[dsh-prompt-easymanager] 从旧状态文件读取配置（" +
                LEGACY_STATE_FILE +
                "），下次写入会落到新文件。旧文件保留不动。",
            );
          } catch {}
        }
        return LEGACY_STATE_FILE;
      }
    } catch {}
    return STATE_FILE;
  }

  function stateWritePath() {
    return STATE_FILE;
  }

  function prunePresets(alive) {
    const s = readState();
    const dropped = {};
    let touched = false;
    const next = {};
    for (const [id, p] of Object.entries(s.presets)) {
      const ghost = (p.prompts ?? []).filter((x) => !alive(x));
      if (ghost.length === 0) {
        next[id] = p;
        continue;
      }
      dropped[id] = ghost;
      touched = true;
      next[id] = { ...p, prompts: p.prompts.filter((x) => alive(x)) };
    }
    if (touched) checkedWrite(writeState, { presets: next });
    return { presets: dropped };
  }

  function readState() {
    try {
      const raw = readFileSync(stateFilePath(), "utf8");
      observe(editorRevision(raw));
      const parsed = JSON.parse(raw);
      const out = {
        global: { enabled: false, presetId: null },
        assignments: {},
        sectionOverrides: {},
        sessionSectionOverrides: {},
        presets: {},
        capabilities: normalizeCapabilitiesState(parsed?.capabilities),
        rewriteStorage: parsed?.rewriteStorage === "shared-v1" ? "shared-v1" : "legacy",
        hasLoaded: parsed?.hasLoaded === true,
      };
      out.presets = normalizePresets(parsed?.presets);
      migrateLegacyState(out, parsed);
      const globalRaw = parsed?.global ?? (out.global.presetId ? out.global : undefined);
      out.global = normalizeGlobal(globalRaw, {
        switchEnabled: parsed?.enabled !== false,
        defaults: parsed?.defaults,
        sectionOverrides: parsed?.sectionOverrides,
        presets: out.presets,
      });
      if (parsed?.sectionOverrides && typeof parsed.sectionOverrides === "object") {
        out.sectionOverrides = normalizeOverrides(parsed.sectionOverrides);
      }

      const legacyPresetIds = Object.keys(out.presets);
      const globalPresetId = out.global?.presetId;
      if (globalPresetId && out.presets[globalPresetId]) {
        legacyPresetIds.splice(legacyPresetIds.indexOf(globalPresetId), 1);
        legacyPresetIds.unshift(globalPresetId);
      }
      for (const id of legacyPresetIds) {
        const preset = out.presets[id];
        const selection = preset.selection ?? { listed: [], excluded: [], sections: {}, known: [] };
        for (const [name, override] of Object.entries(selection.sections ?? {})) {
          if (out.sectionOverrides[name] || !override || typeof override.text !== "string") continue;
          out.sectionOverrides[name] = {
            action: "replace",
            text: override.text,
            original: override.original ?? "",
            originalHash: override.originalHash ?? "",
            savedAt: override.savedAt ?? "",
            acceptedDrift: false,
          };
        }
        out.presets[id] =
          normalizePreset({
            ...preset,
            selection: { ...selection, sections: {} },
          }) ?? preset;
      }
      const perSession = parsed?.sessionSectionOverrides;
      if (perSession && typeof perSession === "object" && !Array.isArray(perSession)) {
        for (const [sid, table] of Object.entries(perSession)) {
          if (typeof sid !== "string" || !sid) continue;
          const norm = normalizeOverrides(table);
          if (Object.keys(norm).length > 0) out.sessionSectionOverrides[sid] = norm;
        }
      }
      ensureDefaultPreset(out);
      return out;
    } catch (error) { if (error.code === "ENOENT") observe(null); }
    const fresh = {
      global: { enabled: false, presetId: null },
      assignments: {},
      sectionOverrides: {},
      sessionSectionOverrides: {},
      presets: {},
      capabilities: normalizeCapabilitiesState(null),
      hasLoaded: false,
    };
    ensureDefaultPreset(fresh);
    return fresh;
  }

  function ensureDefaultPreset(out) {
    if (out.hasLoaded === true) return;
    out.hasLoaded = true;
    if (Object.keys(out.presets).length > 0) return;
    const id = presetId(DEFAULT_PRESET_NAME, Object.keys(out.presets));
    out.presets[id] = capturePreset({
      name: DEFAULT_PRESET_NAME,
      prompts: [],
      sections: {},
      note: "刚装上时的默认：三段都用 dsh 原生的。改哪一段，它就会挪进「改动提示词」。",
    });
  }

  function migrateLegacyState(out, parsed) {
    const map = parsed?.assignments;
    if (!map || typeof map !== "object" || Array.isArray(map)) return;
    const MIGRATED = "（旧配置）";
    for (const [sid, value] of Object.entries(map)) {
      if (typeof sid !== "string" || !sid) continue;
      if (Array.isArray(value)) {
        const prompts = value.filter((x) => typeof x === "string" && x && x !== NONE_SENTINEL);
        if (prompts.length === 0) {
          out.assignments[sid] = null;
          continue;
        }
        const same = matchPreset({ prompts, sections: {} }, out.presets);
        if (same) {
          out.assignments[sid] = same.id;
          continue;
        }
        const name = `${MIGRATED} ${prompts.slice(0, 3).join("、")}`;
        const byName = Object.entries(out.presets).find(([, p]) => p.name === name);
        if (byName) {
          out.assignments[sid] = byName[0];
          continue;
        }
        const id = presetId(name, Object.keys(out.presets));
        out.presets[id] = capturePreset({ name, prompts, sections: {} });
        out.assignments[sid] = id;
        continue;
      }
      if (value === null) {
        out.assignments[sid] = null;
      } else if (typeof value === "string" && value && value !== NONE_SENTINEL) {
        out.assignments[sid] = value;
      }
    }

    const defs = (Array.isArray(parsed?.defaults) ? parsed.defaults : []).filter(
      (x) => typeof x === "string" && x && x !== NONE_SENTINEL,
    );
    if (defs.length > 0) {
      const secs =
        parsed?.sectionOverrides && typeof parsed.sectionOverrides === "object"
          ? normalizeOverrides(parsed.sectionOverrides)
          : {};
      const same = matchPreset({ prompts: defs, sections: secs }, out.presets);
      if (!same) {
        const name = `${MIGRATED} 全局 ${defs.slice(0, 3).join("、")}`;
        const byName = Object.entries(out.presets).find(([, p]) => p.name === name);
        if (!byName) {
          const id = presetId(name, Object.keys(out.presets));
          out.presets[id] = capturePreset({ name, prompts: defs, sections: secs });
        }
      }
    }

    const globalLegacy =
      parsed?.sectionOverrides && typeof parsed.sectionOverrides === "object"
        ? selectionFromSectionsInput(parsed.sectionOverrides)
        : null;
    if (
      parsed?.rewriteStorage !== "shared-v1" &&
      globalLegacy &&
      (globalLegacy.listed.length > 0 || globalLegacy.excluded.length > 0)
    ) {
      const gid = typeof parsed?.global?.presetId === "string" ? parsed.global.presetId : null;
      const target = gid && out.presets[gid] ? out.presets[gid] : null;
      if (target) {
        const current = normalizeSelection(target.selection);
        out.presets[gid] = normalizePreset({
          ...target,
          selection: normalizeSelection({
            listed: [...new Set([...current.listed, ...globalLegacy.listed])],
            excluded: [...new Set([...current.excluded, ...globalLegacy.excluded])],
            sections: { ...current.sections, ...globalLegacy.sections },
            known: [...new Set([...current.known, ...globalLegacy.known])],
          }),
        });
      } else {
        const name = "（旧配置）全局系统提示词";
        const existing = Object.entries(out.presets).find(([, p]) => p.name === name);
        const id = existing?.[0] ?? presetId(name, Object.keys(out.presets));
        if (!existing) {
          out.presets[id] = capturePreset({ name, prompts: [], selection: globalLegacy });
        }
        out.global = { enabled: parsed?.enabled !== false, presetId: id };
      }
    }

    const sessionLegacy = parsed?.sessionSectionOverrides;
    if (sessionLegacy && typeof sessionLegacy === "object" && !Array.isArray(sessionLegacy)) {
      for (const [sid, table] of Object.entries(sessionLegacy)) {
        const sel = selectionFromSectionsInput(table);
        if (sel.listed.length === 0 && sel.excluded.length === 0) continue;
        const baseId = typeof out.assignments[sid] === "string" ? out.assignments[sid] : null;
        const base = baseId && out.presets[baseId] ? out.presets[baseId] : null;
        const name = `（旧配置）会话 ${sid}`;
        const existing = Object.entries(out.presets).find(([, p]) => p.name === name);
        const id = existing?.[0] ?? presetId(name, Object.keys(out.presets));
        if (!existing) {
          out.presets[id] = capturePreset({
            name,
            prompts: base?.prompts ?? [],
            selection: {
              listed: [...(base?.selection?.listed ?? []), ...sel.listed],
              excluded: [...(base?.selection?.excluded ?? []), ...sel.excluded],
              sections: { ...(base?.selection?.sections ?? {}), ...sel.sections },
              known: [...(base?.selection?.known ?? []), ...sel.known],
            },
          });
        }
        out.assignments[sid] = id;
      }
    }
  }

  function editActivePresetSelection({ sessionId, fallbackToGlobal = false, edit }) {
    const s = readState();
    let found = presetForSession({
      sessionId,
      assignments: s.assignments,
      global: s.global,
      presets: s.presets,
    });
    if (fallbackToGlobal && (!found || !found.preset)) {
      const id = s.global?.presetId;
      if (id && s.presets[id]) found = { id, preset: s.presets[id], source: "global" };
    }
    if (!found?.preset) {
      return { ok: false, outcome: "no-active-preset", error: "没有生效的预设，无法更改段落 tag。" };
    }
    const selection = edit(found.preset.selection ?? normalizeSelection(null));
    const next = normalizePreset({ ...found.preset, selection: { ...selection, sections: {} } });
    if (!next) return { ok: false, outcome: "bad-preset", error: "无法更新预设段落 tag。" };
    checkedWrite(writeState, { presets: { ...s.presets, [found.id]: next } });
    return {
      ok: true,
      presetId: found.id,
      via: found.source ?? "unknown",
      fellBack: found.source === "global",
    };
  }

  function writeState(state, options = {}) {
    try { return withDataLockSync(STATE_FILE, () => writeLockedState(state, options)); }
    catch (error) { if (options.strict) throw error; return { ok: false, error: error.message }; }
  }
  function writeLockedState(state, options = {}) {
    let temporary = null;
    try {
      const lease = dataLockContext(STATE_FILE);
      const expected = observations.has(lease) ? observations.get(lease) : observed;
      if (expected !== undefined && expected !== diskRevision()) throw new Error("配置已被其他进程修改，本次未保存。请重新读取后核对草稿。");
      const source = stateFilePath();
      if (existsSync(source)) {
        const saved = JSON.parse(readFileSync(source, "utf8"));
        if (!saved || typeof saved !== "object" || Array.isArray(saved)) throw new Error("状态文件格式不正确，未覆盖原文件");
        for (const key of ["presets", "assignments", "global", "sectionOverrides", "sessionSectionOverrides"]) {
          if (saved[key] != null && (typeof saved[key] !== "object" || Array.isArray(saved[key]))) throw new Error(`状态文件 ${key} 格式不正确，未覆盖原文件`);
        }
      }
      mkdirSync(dirname(STATE_FILE), { recursive: true });
      const onDisk = readState();
      const rawPresets =
        state && "presets" in state && state.presets ? normalizePresets(state.presets) : onDisk.presets;
      const presets = Object.fromEntries(
        Object.entries(rawPresets)
          .map(([id, preset]) => [
            id,
            normalizePreset({
              ...preset,
              selection: { ...(preset.selection ?? {}), sections: {} },
            }),
          ])
          .filter(([, preset]) => preset),
      );
      const merged = {
        global: {
          enabled:
            state && state.global && "enabled" in state.global
              ? state.global.enabled === true
              : onDisk.global.enabled,
          presetId:
            state && state.global && "presetId" in state.global
              ? typeof state.global.presetId === "string" && state.global.presetId
                ? state.global.presetId
                : null
              : onDisk.global.presetId,
        },
        assignments: pickPresetAssignments(state, onDisk),
        sectionOverrides:
          state && "sectionOverrides" in state
            ? normalizeOverrides(state.sectionOverrides)
            : onDisk.sectionOverrides,
        sessionSectionOverrides: {},
        presets,

        capabilities:
          state && "capabilities" in state
            ? normalizeCapabilitiesState(state.capabilities)
            : onDisk.capabilities,
        rewriteStorage: "shared-v1",
        hasLoaded: onDisk.hasLoaded === true,
        updatedAt: new Date().toISOString(),
      };
      temporary = `${stateWritePath()}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(temporary, JSON.stringify(merged, null, 2), "utf8");
      renameSync(temporary, stateWritePath());
      observed = diskRevision();
      observe(observed);
      return { ok: true };
    } catch (error) {
      try {
        if (temporary && existsSync(temporary)) unlinkSync(temporary);
      } catch {}
      if (options.strict) throw error;
      return { ok: false, error: String(error.message ?? error) };
    }
  }

  function pickPresetAssignments(state, onDisk) {
    if (!state || !("assignments" in state) || !state.assignments) return onDisk.assignments;
    const out = {};
    for (const [sid, v] of Object.entries(state.assignments)) {
      if (typeof sid !== "string" || !sid) continue;
      if (Array.isArray(v)) return onDisk.assignments;
      if (v === null) out[sid] = null;
      else if (typeof v === "string" && v) out[sid] = v;
    }
    return out;
  }
  return { stateFilePath, stateWritePath, prunePresets, readState, editActivePresetSelection, writeState };
}

// Connection owns registration disposal; handlers receive explicit storage and host dependencies.
import { estimateTokens, CATEGORIES } from "./prompt-library.mjs";
import { withDataLock, DataBusyError } from "./data-lock.mjs";
import { makeOverride, OVERRIDE_ACTIONS } from "./section-overrides.mjs";
import {
  presetId,
  capturePreset,
  summarizePreset,
  presetForSession,
  presetLabel,
  presetSignature,
} from "./presets.mjs";
import { findEmptySlots, SECTION_SLOTS } from "./section-slots.mjs";
import { selectionFromSectionsInput } from "./state-helpers.mjs";
import {
  isEmptySelection,
  normalizeSelection,
  applySelectionEdit,
  projectSelection,
} from "./prompt-selection.mjs";
import { handlePresets } from "./routes/presets.mjs";
import { handleSections } from "./routes/sections.mjs";
import { handleState } from "./routes/state.mjs";
import { handleSessions } from "./routes/sessions.mjs";
import { handleLibrary } from "./routes/library.mjs";
import { handleCapabilities } from "./routes/capabilities.mjs";
import { handlePatch } from "./routes/patch.mjs";
import { handleReview } from "./routes/review.mjs";
import { detectPersonaShadow } from "./capabilities/preset-shadow.mjs";
import { activeRow, STRONG_ROW } from "./capabilities/runtime.mjs";
import { resolvePluginsRoot } from "./host-patch/apply.mjs";
import { serializePresetBundle, parsePresetBundle } from "./preset-transfer.mjs";
export function mountHostRoutes(ctx, deps) {
  const { jsonOf, injector, rowStatus, strongReport } = deps;
  const {
    PLUGIN_ID,
    STATE_PATH,
    ASSIGN_PATH,
    PREVIEW_PATH,
    RELOAD_PATH,
    EDIT_PATH,
    SECTIONS_PATH,
    PRESETS_PATH,
    GLOBAL_PATH,
    CAPABILITIES_PATH,
    PATCH_PATH,
    BOOT_AT,
    stateWritePath,
    prunePresets,
    readState,
    editActivePresetSelection,
    writeState,
    HERE,
    PROMPTS_DIR,
    CATALOG_PATH,
    dshVersion,
    injectorOf,
    libraryOf,
    storeOf,
    diag,
    libraryList,
    libraryErrors,
    publicDiag,
    classifySession,
    findAgentFor,
    syncInjector,
  } = deps;
  ctx.effect(() => {
    const connection = ctx.connection ?? (typeof ctx.get === "function" ? ctx.get("connection") : undefined);
    if (!connection?.fetch?.register) {
      diag.routeRegistered = false;
      diag.routeError = "connection.fetch.register 不可用";
      console.error(
        `[${PLUGIN_ID}] 无法注册路由：connection.fetch.register 不可用。会话头部的提示词选择器将无法工作。`,
      );
      return () => {};
    }
    diag.routeRegistered = true;
    diag.routeError = null;

    const handleRequest = async (request) => {
      const url = new URL(request.url, "http://localhost");
      const path = url.pathname;
      const reviewResponse = await handleReview(request, url, { STATE_PATH, injector, readState, libraryOf, ctx, jsonOf, publicDiag, requestEvidence: deps.requestEvidence });
      if (reviewResponse) return reviewResponse;

      const stateResponse = await handleState(request, url, {
        STATE_PATH,
        GLOBAL_PATH,
        ctx,
        injectorOf,
        readState,
        writeState,
        libraryList,
        CATEGORIES,
        presetSignature,
        presetLabel,
        publicDiag,
        diag,
        jsonOf,
        syncInjector,
        CATALOG_PATH,
      });
      if (stateResponse) return stateResponse;

      const sectionResponse = await handleSections(request, url, {
        SECTIONS_PATH,
        injector,
        readState,
        presetForSession,
        projectSelection,
        findEmptySlots,
        SECTION_SLOTS,
        OVERRIDE_ACTIONS,
        presetSignature,
        diag,
        jsonOf,
        writeState,
        editActivePresetSelection,
        normalizeSelection,
        applySelectionEdit,
        makeOverride,
        syncInjector: () => syncInjector(ctx),
        personaShadowFor: (sessionId, found) => {
          try {
            const agent = findAgentFor(ctx, found?.agentId ?? sessionId);
            let agentPreset = null;
            try {
              agentPreset = agent ? (ctx.get("agentPresets")?.composedPreset?.(agent.ctx) ?? null) : null;
            } catch {}
            return detectPersonaShadow({
              agent,
              agentPreset,
              sections: found?.outcome === "ok" ? found.sections : undefined,
            });
          } catch {
            return null;
          }
        },
      });
      if (sectionResponse) return sectionResponse;

      const presetResponse = await handlePresets(request, url, {
        ctx,
        PRESETS_PATH,
        injector,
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
        transferPaths: { state: stateWritePath(), catalog: CATALOG_PATH, prompts: PROMPTS_DIR },
      });
      if (presetResponse) return presetResponse;

      const sessionResponse = await handleSessions(request, url, {
        ctx,
        PREVIEW_PATH,
        requestEvidence: deps.requestEvidence,
        RELOAD_PATH,
        ASSIGN_PATH,
        injector,
        libraryOf,
        libraryList,
        readState,
        writeState,
        syncInjector,
        prunePresets,
        classifySession,
        diag,
        jsonOf,
      });
      if (sessionResponse) return sessionResponse;

      const patchResponse = await handlePatch(request, url, {
        PATCH_PATH,
        jsonOf,
        diag,
        pluginsRoot: resolvePluginsRoot(HERE),
        strongRuntime: () => activeRow(STRONG_ROW),
      });
      if (patchResponse) return patchResponse;

      const capabilitiesResponse = await handleCapabilities(request, url, {
        ctx, injector,
        findAgentFor: (id) => findAgentFor(ctx, id),
        CAPABILITIES_PATH,
        readState,
        writeState,
        jsonOf,
        diag,
        rows: rowStatus,
        strongReport,
        bootAt: BOOT_AT,
        dshVersion,
      });
      if (capabilitiesResponse) return capabilitiesResponse;

      const libraryResponse = await handleLibrary(request, url, {
        EDIT_PATH,
        ctx,
        readState,
        libraryOf,
        storeOf,
        libraryList,
        libraryErrors,
        estimateTokens,
        CATEGORIES,
        CATALOG_PATH,
        PROMPTS_DIR,
        injectorOf,
        prunePresets,
        syncInjector,
        diag,
        jsonOf,
      });
      if (libraryResponse) return libraryResponse;

      return new Response("Not Found", { status: 404 });
    };

    const disposers = [
      STATE_PATH,
      ASSIGN_PATH,
      PREVIEW_PATH,
      RELOAD_PATH,
      GLOBAL_PATH,
      EDIT_PATH,
      SECTIONS_PATH,
      PRESETS_PATH,
      CAPABILITIES_PATH,
      PATCH_PATH,
    ].map((p) =>
      connection.fetch.register({
        path: p,
        methods: ["GET", "POST"],
        requestBody: "buffered",
        fetch: async (request) => {
          if (request.method !== "POST") return handleRequest(request);
          try { return await withDataLock(stateWritePath(), () => handleRequest(request)); }
          catch (error) {
            if (!(error instanceof DataBusyError)) throw error;
            return jsonOf({ ok: false, outcome: error.outcome, error: error.message }, 409);
          }
        },
      }),
    );

    return () => {
      diag.routeRegistered = false;
      for (const d of disposers) {
        try {
          d();
        } catch {}
      }
    };
  });
}

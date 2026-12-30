// Host entry: environment, diagnostics, runtime wiring and lifecycle.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createSessionInjector } from "./scripts/lib/session-injection.mjs";
import { liveRootAgents, liveAgents } from "./scripts/lib/host-api.mjs";
import { loadedIdentity } from "./scripts/lib/runtime-identity.mjs";
import { createPromptLibrary, createPromptStore } from "./scripts/lib/prompt-library.mjs";
import { presetForSession } from "./scripts/lib/presets.mjs";
import { SECTION_SLOTS } from "./scripts/lib/section-slots.mjs";
import { toInjectorState } from "./scripts/lib/state-helpers.mjs";
import { createDiagnostics } from "./scripts/lib/diagnostics.mjs";
import { migrateLibraryOutOfPackage } from "./scripts/lib/library-migration.mjs";
import { writeHeartbeat, makeHeartbeat, cleanupStaleTmp } from "./scripts/lib/heartbeat.mjs";
import { ROWS } from "./scripts/lib/capabilities/rows.mjs";
import { rowsReport, writePresence } from "./scripts/lib/capabilities/presence.mjs";
import { strongStatus } from "./scripts/lib/capabilities/strong-verify.mjs";
import {
  activateRow,
  activeRow,
  CAPABILITIES_ROW,
  STRONG_ROW,
} from "./scripts/lib/capabilities/runtime.mjs";
import { probeHost } from "./scripts/lib/capabilities/approval-grant.mjs";
import { resolvePluginsRoot } from "./scripts/lib/host-patch/apply.mjs";
import { createStateStore } from "./scripts/lib/host-state.mjs";
import { mountHostRoutes } from "./scripts/lib/host-routes.mjs";
import { inspectHost } from "./scripts/lib/host-inspection.mjs";
import { capabilityRows } from "./scripts/lib/capabilities/status.mjs";
import { createRequestEvidence, savedConfigurationRevision } from "./scripts/lib/request-evidence.mjs";
import { approvalFacts } from "./scripts/lib/capabilities/context-policy.mjs";

const PLUGIN_ID = "dsh-prompt-easymanager";
const PLUGIN_NAME = "个人提示词";
const PLUGIN_VERSION = "0.5.5";

export const STATE_PATH = "/api/prompt-easymanager/state";
export const ASSIGN_PATH = "/api/prompt-easymanager/assign";
export const PREVIEW_PATH = "/api/prompt-easymanager/preview";
export const RELOAD_PATH = "/api/prompt-easymanager/reload";
export const EDIT_PATH = "/api/prompt-easymanager/edit";
export const SECTIONS_PATH = "/api/prompt-easymanager/sections";
export const PRESETS_PATH = "/api/prompt-easymanager/presets";
export const GLOBAL_PATH = "/api/prompt-easymanager/global";
export const CAPABILITIES_PATH = "/api/prompt-easymanager/capabilities";
export const PATCH_PATH = "/api/prompt-easymanager/patch";

const ROUTE_COUNT = 10;

const BOOT_AT = new Date().toISOString();

const STATE_DIR = process.env.DSH_HOME || join(homedir(), ".dsh");
const STATE_FILE = join(STATE_DIR, "dsh-prompt-easymanager-state.json");

const LEGACY_STATE_FILE = join(STATE_DIR, "dsh-prompt-manager-state.json");
const { stateFilePath, stateWritePath, prunePresets, readState, editActivePresetSelection, writeState } =
  createStateStore({ stateFile: STATE_FILE, legacyStateFile: LEGACY_STATE_FILE });

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNTIME_IDENTITY = loadedIdentity(HERE, BOOT_AT);

const PROMPTS_DIR =
  process.env.DSH_PROMPT_EASYMANAGER_CATALOG !== undefined
    ? dirname(process.env.DSH_PROMPT_EASYMANAGER_CATALOG)
    : join(STATE_DIR, "prompts");
const CATALOG_PATH = process.env.DSH_PROMPT_EASYMANAGER_CATALOG || join(PROMPTS_DIR, "catalog.json");

const LEGACY_IN_PACKAGE_DIR = join(HERE, "prompts");
const LIBRARY_MIGRATION = migrateLibraryOutOfPackage({
  legacyDir: LEGACY_IN_PACKAGE_DIR,
  targetDir: PROMPTS_DIR,
  targetCatalog: CATALOG_PATH,
});

const HEARTBEAT_FILE = join(STATE_DIR, "dsh-prompt-easymanager-heartbeat.json");

function dshVersion(ctx) {
  let hostRoot;
  try { if (ctx?.baseUrl?.startsWith("file:")) hostRoot = dirname(fileURLToPath(ctx.baseUrl)); } catch {}
  const roots = [hostRoot, process.argv[1] && dirname(process.argv[1]), HERE].filter(Boolean);
  for (const root of roots) {
    let dir = root;
    for (let up = 0; up < 8; up++) {
      for (const p of [
        join(dir, "package.json"),
        join(dir, "node_modules", "@deepseek-ai", "dsh", "package.json"),
      ]) {
        try {
          const pkg = JSON.parse(readFileSync(p, "utf8"));
          if (pkg.name === "@deepseek-ai/dsh" && typeof pkg.version === "string") return pkg.version;
        } catch {}
      }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return null;
}

function heartbeatBase(phase, extra) {
  return makeHeartbeat({
    phase,
    pluginId: PLUGIN_ID,
    version: PLUGIN_VERSION,
    dshVersion: dshVersion(),
    nodeVersion: process.version,
    runtime: RUNTIME_IDENTITY,
    stateFile: stateFilePath(),
    stateWriteFile: stateWritePath(),
    stateDir: STATE_DIR,
    promptsDir: PROMPTS_DIR,
    catalogPath: CATALOG_PATH,
    routeCount: ROUTE_COUNT,
    sectionCount: SECTION_SLOTS.length,
    libraryMigration: LIBRARY_MIGRATION,
    ...extra,
  });
}

function beat(phase, extra) {
  writeHeartbeat(HEARTBEAT_FILE, heartbeatBase(phase, extra));
}

cleanupStaleTmp(HEARTBEAT_FILE);

beat("starting");

function injectorOf(ctx) {
  const perCtx = ctx && ctx.__pmInjector;
  if (perCtx) return perCtx;
  return activeInjector;
}

let activeInjector = null;
let activeLibrary = null;
let activeStore = null;
let hostCtxRef = null;

function libraryOf(ctx) {
  const perCtx = ctx && ctx.__pmLibrary;
  if (perCtx) return perCtx;
  return activeLibrary;
}

function storeOf(ctx) {
  const perCtx = ctx && ctx.__pmStore;
  if (perCtx) return perCtx;
  return activeStore;
}

const diag = {
  routeRegistered: false,
  routeError: null,
  lastPost: null,
  lastSections: null,
  lastPresets: null,
  lastToggle: null,
  lastSessionCheck: null,
  lastPreview: null,
  assignCount: 0,
  reloadCount: 0,
  editCount: 0,
};

const diagnostics = createDiagnostics({
  diag,
  pluginVersion: PLUGIN_VERSION,
  catalogPath: CATALOG_PATH,
  stateFile: STATE_FILE,
  libraryOf,
  getActiveInjector: () => activeInjector,
  getActiveLibrary: () => activeLibrary,
  getHostContext: () => hostCtxRef,
});
const {
  sessionStates,
  libraryList,
  libraryErrors,
  listAgentsDiag,
  publicDiag,
  classifySession,
  findAgentFor,
} = diagnostics;

function syncInjector(ctx) {
  const inj = injectorOf(ctx);
  if (!inj) return;
  try {
    inj.restore(toInjectorState(readState()));
    inj.reattachAll();
  } catch (err) {
    console.error(`[${PLUGIN_ID}] 同步注入器失败：${err?.message ?? String(err)}`);
  }
}

const objectOutput = {
  schema: { type: "object", additionalProperties: true },
  render: (_args, value) => [{ type: "text", text: JSON.stringify(value) }],
};

const promptTool = {
  name: "prompt_manager",
  description:
    "查看「个人提示词」插件的运行状态：可用提示词清单、每个会话当前的分配与挂载情况、" +
    "以及诊断信息。用于排查「选了提示词但没生效」。",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  output: objectOutput,
  execute() {
    const snap = activeInjector ? activeInjector.snapshot() : { defaults: [], assignments: {} };
    return {
      plugin: PLUGIN_ID,
      name: PLUGIN_NAME,
      pluginVersion: PLUGIN_VERSION,
      catalogPath: CATALOG_PATH,
      stateFile: STATE_FILE,
      stateVersion: snap.version ?? 2,
      defaults: snap.defaults ?? [],
      prompts: libraryList(hostCtxRef),
      libraryErrors: libraryErrors(),
      sessions: sessionStates(),
      liveAgents: listAgentsDiag(),
      seenAgentIds: activeInjector ? activeInjector.seenAgentIds() : [],
      diag: publicDiag(),
      notes: [
        "一个会话可以挂多条提示词，各自按 order 排序插入；改分配后下一次请求更新，旧历史保留，模型遵循需单独核对。",
        "未显式指定的会话用「全局默认」（defaults）；显式设成空数组 = 该会话不注入。",
        "生效前提：那个会话的 agent 还活着。未加载的会话会在被打开时自动补挂。",
        "提示词有分类（category）：identity / domain / tool / output / other，也可以自定义。" +
          "分类只影响界面分组；真正决定插入位置的是 order。",
        "v0.1.9 起已删除 replace（替换）模式 —— 它会顶掉 dsh 原生的身份声明和全部工具用法说明。",
        "状态文件每条记录约 60 字节；不做自动清理（没有安全的「会话是否存在」接口），" +
          "需要时用 prune() 手动清。",
      ],
    };
  },
};

export const name = PLUGIN_ID;
export const inject = ["tools", "systemPrompt", "connection", "agents"];

function heartbeatCounts(library) {
  try {
    const list = library.list();
    return { prompts: list.length, errors: list.errors?.length ?? 0 };
  } catch (err) {
    return { prompts: null, errors: null, listError: String(err) };
  }
}

function applyInner(ctx) {
  const requestEvidence = createRequestEvidence({ configurationRevision(sessionId) {
    const currentLibrary = libraryOf(ctx);
    currentLibrary.reload();
    const state = readState();
    const owner = injectorOf(ctx)?.configurationSessionOf(sessionId);
    return savedConfigurationRevision(owner === null ? { ...state, assignments: { ...state.assignments, [sessionId]: null } } : state,
      currentLibrary, owner ?? sessionId);
  } });
  ctx.effect(() => {
    const dispose = ctx.on("llm/stream", (request, next) => requestEvidence.observe(request, next));
    return () => { dispose?.(); requestEvidence.clear(); };
  });
  ctx.effect(() => activateRow(PLUGIN_ID));
  const rowStatus = () => capabilityRows({
    definitions: ROWS, ctx,
    history: rowsReport(ROWS.map((r) => r.id), BOOT_AT),
    host: inspectHost(activeRow(STRONG_ROW)?.pluginsRoot ?? resolvePluginsRoot(HERE), ["system-prompt", "persona", "agent-loop", "user-approval", "sandbox"]),
    state: readState().capabilities,
    strong: strongReport(),
  });
  const strongReport = () =>
    strongStatus({
      get: (service) => ctx.get?.(service),
      purgeDetected:
        probeHost(activeRow(STRONG_ROW)?.pluginsRoot ?? resolvePluginsRoot(HERE)).patched === true,
    });
  const library = createPromptLibrary({ catalogPath: CATALOG_PATH, baseDir: PROMPTS_DIR });
  activeLibrary = library;
  const store = createPromptStore({ catalogPath: CATALOG_PATH, baseDir: PROMPTS_DIR });
  activeStore = store;
  const factsFor = (agent) => approvalFacts(agent, { state: readState().capabilities, pluginsRoot: resolvePluginsRoot(HERE) });
  try {
    ctx.__pmLibrary = library;
    ctx.__pmStore = store;
  } catch {}

  const injector = createSessionInjector({
    resolvePrompt: (id) => library.resolve(id),
    saveState: writeState,
    topLevelOnly: true,
    inheritSubagentPrompts: true,
    isEnabled: () => true,
    getToolText: (sessionId, agent) => {
      if (!activeRow(CAPABILITIES_ROW) || readState().capabilities?.toolText !== true) return false;
      const target = agent ?? liveRootAgents(ctx.get?.("agents")).find((a) => String(a.session?.id ?? a.id).replace(/^session-/, "").toLowerCase() === String(sessionId).replace(/^session-/, "").toLowerCase());
      return factsFor(target).toolTextEnabled;
    },
    getApprovalFacts: factsFor,
    contextEnabled: () => Boolean(activeRow(CAPABILITIES_ROW)) && readState().capabilities?.contextPolicy === true,
    getSectionOverrides: (sessionId) => {
      const s = readState();
      const found = presetForSession({
        sessionId,
        assignments: s.assignments,
        global: s.global,
        presets: s.presets,
      });
      if (!found || !found.preset) return null;

      const sel = found.preset.selection ?? { listed: [], excluded: [], sections: {}, known: [] };

      return { ...sel, sections: s.sectionOverrides };
    },
  });
  injector.restore(toInjectorState(readState()));
  activeInjector = injector;
  try {
    ctx.__pmInjector = injector;
  } catch {}
  hostCtxRef = ctx;

  try {
    const live = liveAgents(ctx.agents);
    if (live) injector.seedAgents(live);
  } catch {}

  let rowsBeatDone = false;
  let rowsBeatTimer = null;

  ctx.effect(() => {
    const onCreated = ({ agent }) => {
      injector.handleAgentCreated(agent);
      if (rowsBeatDone) return;
      rowsBeatDone = true;
      rowsBeatTimer = setTimeout(() => {
        try {
          beat("ready", { counts: heartbeatCounts(library), rows: rowStatus(), strong: strongReport() });
        } catch {}
      }, 100);
    };
    const onDisposed = ({ agent }) => { injector.handleAgentDisposed(agent); requestEvidence.remove(agent?.session?.id ?? agent?.id); };
    ctx.on("agent/created", onCreated);
    ctx.on("agent/disposed", onDisposed);
    return () => {
      if (rowsBeatTimer) clearTimeout(rowsBeatTimer);
      injector.disposeAll();
    };
  });

  const jsonHeaders = { "cache-control": "no-store" };

  const jsonOf = (body, status) =>
    Response.json(body, status === undefined ? { headers: jsonHeaders } : { status, headers: jsonHeaders });

  mountHostRoutes(ctx, {
    requestEvidence,
    jsonOf,
    injector,
    rowStatus,
    strongReport,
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
    dshVersion: () => dshVersion(ctx),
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
  });

  ctx.effect(() => {
    ctx.tools.register(promptTool);
  });

  writePresence(PLUGIN_ID, { version: PLUGIN_VERSION, routes: ROUTE_COUNT });

  beat("ready", {
    counts: heartbeatCounts(library),
    rows: rowStatus(),
    strong: strongReport(),
  });
}

export function apply(ctx) {
  try {
    applyInner(ctx);
  } catch (err) {
    beat("failed", { error: err });
    throw err;
  }
}

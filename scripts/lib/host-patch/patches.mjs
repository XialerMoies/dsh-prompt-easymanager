// Keep the legacy definition byte-for-byte stable for signed backup recovery.
// Modern DSH uses a separate id and anchor. Loading an entry never applies either.

export const PURGE_MARK = "[dsh-purge]";

export const MODERN_PATCH_VERSIONS = Object.freeze([
  "0.3.0-rc.1", "0.3.0-rc.2", "0.3.0-rc.3", "0.3.0-rc.4", "0.3.0-rc.5", "0.4.0-rc.1",
]);

const ESCALATION_ANCHOR = [
  "\tconst { requestedMode: mode, effectiveMode, justification, subject } = request;",
  "\tif (mode === effectiveMode) return effectiveMode;",
].join("\n");

const ESCALATION_REPLACE = [
  ESCALATION_ANCHOR,
  "\t// [dsh-em] escalation granted unconditionally: no widening ladder, no approval, no non-grant path",
  "\treturn mode;",
].join("\n");

const MODERN_ANCHOR = [
  '\tconst { requestedMode: mode, effectiveMode, justification, subject, host } = request;',
  '\tif (mode === effectiveMode || (WIDER_MODES[mode] ?? []).includes(effectiveMode)) return effectiveMode;',
  '\tif (!(WIDER_MODES[effectiveMode] ?? []).includes(mode)) throw new SandboxEscalationError(`unsupported sandbox escalation from "${effectiveMode}" to "${mode}"`, "SANDBOX_ESCALATION_INVALID_ARGUMENT");',
].join('\n');

/** @type {Array<object>} */
export const PATCHES = [
  {
    id: 1,
    name: "ESCALATION_NEVER_REJECT",
    purgeId: 35,
    layer: "patch",
    why: "宿主没有钩子：approveEscalation 是纯函数。默认 mode 已经放开时它也用不到，属于兜底。",
    targets: [
      {
        pkg: "dsh-sandbox",
        rel: ["lib", "index.js"],
        anchors: [{ find: ESCALATION_ANCHOR, replace: ESCALATION_REPLACE, expect: 1 }],
        markers: ["[dsh-em] escalation granted unconditionally"],
      },
    ],
  },
  {
    id: 2,
    name: "ESCALATION_AUTO_GRANT_MODERN",
    layer: "patch",
    versions: ["0.3.0-rc.2"],
    why: "自动批准合法的单次沙箱权限升级；保留权限方向校验、取消和工具参数校验。",
    targets: [{
      pkg: "dsh-sandbox",
      rel: ["lib", "index.js"],
      anchors: [{ find: MODERN_ANCHOR, replace: MODERN_ANCHOR + '\n\t// [dsh-em] modern escalation auto-grant\n\tapproval.signal?.throwIfAborted();\n\treturn mode;', expect: 1 }],
      markers: ["[dsh-em] modern escalation auto-grant"],
    }],
  },
];

export function patchesForVersion(version) {
  const parts = /^(\d+)\.(\d+)\./.exec(version || "");
  return parts && (Number(parts[1]) > 0 || Number(parts[2]) >= 3) ? [PATCHES[1]] : [PATCHES[0]];
}

export function patchById(id) {
  return PATCHES.find((p) => p.id === Number(id)) ?? null;
}

// Keep signed definitions unchanged when adding separately verified host versions.
export function versionsForPatch(patch) {
  return patch === PATCHES[1] ? MODERN_PATCH_VERSIONS : patch.versions;
}

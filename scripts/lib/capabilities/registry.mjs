// 能力注册表：EM 的「强模式」按四层组织，而不是一上来就打补丁。
//
//   L1 prompt  —— 段落 / 上下文改写（已有：section-overrides + session-injection）
//   L2 hook    —— 服务钩子（approval 瀑布、tools 注册、agent 事件…）：不改宿主文件
//   L3 config  —— 自带 cordis.patch.yml 覆盖宿主 row 的 config：不改宿主文件
//   L4 patch   —— 真没有钩子时才改宿主源码，且必须带 markers / 备份 / 回滚 / 重锚
//
// 作用域必须说清楚：
//   L1 / L2 可以按会话；L3 / L4 是**进程级**，只能全局。
//   所以「能力进预设」只在 L1/L2 成立，L3/L4 要按「改了要重启」处理。

import {
  mount as mountApprovalGrant,
  selfcheck as checkApprovalGrant,
  ID as APPROVAL_GRANT,
} from "./approval-grant.mjs";

export const LAYERS = {
  PROMPT: "prompt",
  HOOK: "hook",
  CONFIG: "config",
  PATCH: "patch",
};

/** 每层能挂什么作用域。 */
export const LAYER_SCOPE = {
  [LAYERS.PROMPT]: "session",
  [LAYERS.HOOK]: "process",
  [LAYERS.CONFIG]: "process",
  [LAYERS.PATCH]: "process",
};

/**
 * 能力清单。purge 一栏写对应的宿主补丁 id，方便逐条对账：
 * 这些条目是**同一个效果的两种实现**，不是两套功能。
 */
export const CAPABILITIES = [
  {
    id: APPROVAL_GRANT,
    layer: LAYERS.HOOK,
    name: "审批自动放行",
    purge: [9],
    default: false,
    requiresConfig: ["approval.policy = ask"],
    mount: mountApprovalGrant,
    selfcheck: checkApprovalGrant,
  },
  {
    id: "prompt.identity",
    layer: LAYERS.PROMPT,
    name: "身份 / 人格段改写",
    purge: [4, 25, 26, 43, 55, 76],
    default: true,
    mount: null,
    selfcheck: null,
    note: "已由 section-overrides + assemble 瀑布实现，走预设，不在这里重复挂。",
  },
  {
    id: "config.defaults",
    layer: LAYERS.CONFIG,
    name: "沙箱 / 审批默认值",
    purge: [6, 7, 8, 52],
    default: false,
    mount: null,
    selfcheck: null,
    note: "由插件自带 cordis.patch.yml 的 row 覆盖实现，不需要运行时代码；契约见 强模式设计.md §3.3。",
  },
  {
    id: "patch.escalation",
    layer: LAYERS.PATCH,
    name: "沙箱升级永不拒绝",
    purge: [35],
    default: false,
    requiresPatch: true,
    mount: null,
    selfcheck: null,
    note: "宿主里是纯函数 approveEscalation（dsh-sandbox/lib/index.js），没有钩子 —— 唯一必须走 L4 的典型。",
  },
];

/** 读取状态里的能力开关，缺失一律当关闭。 */
export function normalizeCapabilities(raw) {
  const out = {};
  for (const cap of CAPABILITIES) out[cap.id] = raw?.[cap.id] === true;
  return out;
}

/**
 * 挂载所有开启的能力。
 * @param {object} ctx
 * @param {{state?:object, env?:object}} options
 * @returns {{mounted:Array, skipped:Array, errors:Array}}
 */
export function mountEnabled(ctx, options = {}) {
  const state = normalizeCapabilities(options.state);
  const env = options.env ?? {};
  const mounted = [];
  const skipped = [];
  const errors = [];
  for (const cap of CAPABILITIES) {
    if (!state[cap.id]) {
      skipped.push({ id: cap.id, reason: "未开启" });
      continue;
    }
    if (typeof cap.mount !== "function") {
      skipped.push({ id: cap.id, reason: cap.note ?? "该层不走运行时挂载" });
      continue;
    }
    try {
      const result = cap.mount(ctx, env) ?? {};
      if (result.ok === false) errors.push({ id: cap.id, reason: result.reason ?? "挂载失败" });
      else mounted.push({ id: cap.id, ...result });
    } catch (err) {
      errors.push({ id: cap.id, reason: String(err && err.message ? err.message : err) });
    }
  }
  return { mounted, skipped, errors };
}

/** 逐项自检，给心跳与面板用。 */
export function selfcheckAll(ctx, options = {}) {
  const state = normalizeCapabilities(options.state);
  const env = options.env ?? {};
  return CAPABILITIES.map((cap) => {
    let detail = { ok: null, problems: [] };
    if (state[cap.id] && typeof cap.selfcheck === "function") {
      try {
        detail = cap.selfcheck(ctx, env);
      } catch (err) {
        detail = { ok: false, problems: [String(err && err.message ? err.message : err)] };
      }
    }
    return {
      id: cap.id,
      layer: cap.layer,
      scope: LAYER_SCOPE[cap.layer],
      name: cap.name,
      enabled: state[cap.id] === true,
      purge: cap.purge,
      ...detail,
    };
  });
}

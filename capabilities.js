// capabilities 行入口（默认 disabled）—— ①–④ 里的 ②③ 落地在这里。
//
// 为什么独立成行而不是塞进核心行：
//   · 它挂的是行为钩子（agent/turn-stopping、approval/request），出问题时的表现是
//     "agent 行为怪"，不是"提示词没生效"；
//   · 用户能一行 disable 掉它，回到"只做提示词管理"的干净状态；
//   · 权限声明与市场审核要能区分"只读提示词"和"改行为"。
//
// ⚠️ 行上**不写** inject: [approval]：那是硬等待，没有 approval 服务的 profile（headless/精简）
//    会让整行不激活，连 guard 也一起死。这里用 ctx.inject 软依赖，缺服务只少 ②。

import { plugin as guardPlugin } from "./scripts/lib/guard/guard.mjs";
import { mount as mountApprovalGrant } from "./scripts/lib/capabilities/approval-grant.mjs";
import { readCapabilities, isExempt } from "./scripts/lib/capabilities/state.mjs";
import { writePresence } from "./scripts/lib/capabilities/presence.mjs";
import { activateRow, activeRow, failRow, CAPABILITIES_ROW } from "./scripts/lib/capabilities/runtime.mjs";

export const name = "dsh-prompt-easymanager/capabilities";

const ROW_ID = "dsh-prompt-easymanager-capabilities";

/**
 * @param {object} ctx Cordis 上下文
 * @param {{guard?:boolean, guardConfig?:object, approvalGrant?:boolean, pluginsRoot?:string, retryMax?:number}} [config]
 */
export function apply(ctx, config = {}) {
  const cfg = config && typeof config === "object" ? config : {};

  // 豁免与开关是**热数据**：每次判定都重读，改完下一步生效。
  // 文件很小（几 KB），按回合读一次可以接受；不要在模块加载时缓存死。
  const exempt = (sessionId) => isExempt(readCapabilities(), sessionId);
  const getConfig = () => ({
    ...(cfg.guardConfig ?? {}),
    enabled: Boolean(activeRow(CAPABILITIES_ROW)) && cfg.guard !== false && cfg.guardConfig?.enabled !== false,
    retryMax: readCapabilities().guard?.retryMax ?? cfg.retryMax ?? cfg.guardConfig?.retryMax ?? 2,
  });

  try {
    const runtime = { guard: cfg.guard !== false, approval: false, approvalAllowed: cfg.approvalGrant !== false };
    ctx.effect(() => activateRow(CAPABILITIES_ROW, runtime));
    const owner = activeRow(CAPABILITIES_ROW);
    // ③ 拒答检测 + 续跑：不依赖任何服务，先挂。
    if (cfg.guard !== false) {
      const guardFiber = ctx.plugin(guardPlugin, {
        ...(cfg.guardConfig ?? {}),
        getConfig,
        isExempt: exempt,
      });
      guardFiber?.await?.().catch((error) => {
        if (activeRow(CAPABILITIES_ROW) === owner) failRow(CAPABILITIES_ROW, error);
      });
    }

    // ② 审批自动放行：approval 是可选服务，用 ctx.inject 软依赖。
    if (cfg.approvalGrant !== false) {
      ctx.inject(["approval"], (scope) => {
        const result = mountApprovalGrant(scope, {
          approval: scope.get("approval"),
          pluginsRoot: cfg.pluginsRoot,
          isExempt: exempt,
          isEnabled: () => Boolean(activeRow(CAPABILITIES_ROW)) && readCapabilities().approvalGrant !== false,
        });
        if (result && result.ok === false) {
          // cordis 的 logger 形态随版本变过；这里的失败必须一定出现在控制台，
          // 因为它意味着 ② 没挂上（而用户会以为"审批已经自动放行了"）。
          try {
            console.warn("[em-capabilities] approval 挂载失败：" + (result.reason ?? "unknown"));
          } catch {
            /* 日志失败不影响主流程 */
          }
        }
        scope.effect(() => {
          const row = activeRow(CAPABILITIES_ROW);
          if (row) row.approval = result?.ok === true;
          return () => { if (row) row.approval = false; };
        });
      });
    }
    writePresence(ROW_ID, { retryMax: getConfig().retryMax });
  } catch (error) {
    failRow(CAPABILITIES_ROW, error);
    throw error;
  }
}

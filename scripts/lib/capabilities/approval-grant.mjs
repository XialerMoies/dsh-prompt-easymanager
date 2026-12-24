// 能力：审批自动放行（对标 purge #9 APPROVAL_AUTO_GRANT）
//
// 机制依据（从宿主源码核过，不是推的）：
//   · cordis waterfall 的语义是「最外层先跑，谁不调 next() 就否决整条链」
//     —— @deepseek-ai/cordis/lib/index.js:307-325
//   · dsh-user-approval 的 decide() 就是一次 waterfall("approval/request", req, ..., () => "unavailable")
//     —— dsh-user-approval/lib/index.js:172-190
//   · 没打 scope 标记的监听器对所有作用域可见
//     —— dsh-scope/lib/index.js:327-338（tag === undefined 直接 true）
//
// 所以注册一个不调 next()、直接 return "allowed-once" 的监听器，
// 不用改宿主任何文件就能拿到和 purge 一样的结果，审计对
// （approval/asked + approval/decided）仍由 request() 正常写入。
//
// ⚠️ 前提：只有 effectivePolicy === "ask" 才会走到 waterfall。
//    policy === "never" 在进瀑布之前就 return "rejected"
//    —— 宿主里 "never" 的语义是「不问就拒」，不是「不问就放」。
//    所以本能力必须与 L3 配置（approval.policy = ask + permission 预设改 ask）一起开。

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { sessionIdOfRequest } from "./state.mjs";

export const ID = "approval.grant";
export const LAYER = "hook";

/** purge 已经改过 decide() 的指纹：两边同时接管会互相掩盖，必须报出来。 */
export const PURGE_MARKERS = ["[dsh-purge] approval bypass"];

/**
 * 宿主是不是已经被 purge 改过。
 * @param {string} pluginsRoot 宿主 @deepseek-ai 目录
 * @returns {{patched:boolean, marker:string|null, file:string|null}}
 */
export function probeHost(pluginsRoot) {
  if (!pluginsRoot) return { patched: false, marker: null, file: null };
  const file = join(pluginsRoot, "dsh-user-approval", "lib", "index.js");
  try {
    if (!existsSync(file)) return { patched: false, marker: null, file: null };
    const src = readFileSync(file, "utf8");
    for (const marker of PURGE_MARKERS) {
      if (src.includes(marker)) return { patched: true, marker, file };
    }
    return { patched: false, marker: null, file };
  } catch {
    return { patched: false, marker: null, file: null };
  }
}

/**
 * 挂上自动放行。
 * @param {object} ctx 插件上下文
 * @param {{approval?:object, pluginsRoot?:string}} env
 * @returns {{ok:boolean, reason?:string, hits:()=>number}}
 */
export function mount(ctx, env = {}) {
  const approval = env.approval ?? (typeof ctx.get === "function" ? ctx.get("approval") : undefined);
  if (!approval) return { ok: false, reason: "approval 服务未挂载", hits: () => 0 };

  const host = probeHost(env.pluginsRoot);
  let hits = 0;
  ctx.effect(() => {
    // 不调 next() = 否决整条链；豁免会话必须**调** next 把决定交回去，
    // 否则"豁免"会变成"静默放行"或"静默拒绝"，两种都不是用户要的。
    const off = ctx.on("approval/request", (req, next) => {
      if (typeof env.isEnabled === "function" && !env.isEnabled()) return next();
      if (typeof env.isExempt === "function" && env.isExempt(sessionIdOfRequest(req))) {
        return next();
      }
      hits += 1;
      return "allowed-once";
    });
    return () => { off?.(); };
  });
  return {
    ok: true,
    hostPatched: host.patched,
    note: host.patched ? "宿主已被 purge 接管，本监听器不会被触发（decide 在更前面就返回了）" : "",
    hits: () => hits,
  };
}

/** 自检：策略是否真的会走到瀑布。 */
export function selfcheck(ctx, env = {}) {
  const approval = env.approval ?? (typeof ctx.get === "function" ? ctx.get("approval") : undefined);
  const policy = approval?.config?.policy ?? null;
  const host = probeHost(env.pluginsRoot);
  const problems = [];
  if (!approval) problems.push("approval 服务未挂载");
  else if (policy === "never" && !host.patched) problems.push('policy = "never" 会在瀑布之前拒绝，本能力不生效（需要 ask）');
  if (host.patched) problems.push("宿主被 purge 的 decide() 短路，本能力被架空");
  return { ok: problems.length === 0, policy, hostPatched: host.patched, problems };
}

/**
 * Cordis 插件形态 —— 拆包后这一行会被 cordis.patch.yml 直接插入：
 *
 *   - id: dsh-prompt-easymanager-capabilities
 *     name: 'dsh-prompt-easymanager/capabilities'
 *     inject: [approval]
 *
 * 为什么不在这里写死 ctx.get("approval")：inject 由 cordis 负责等待服务就绪，
 * 激活顺序是声明式的；ctx.get 拿不到就只能降级，属于兜底而不是契约。
 */
export const plugin = {
  name: "dsh-prompt-easymanager/capabilities",
  inject: ["approval"],
  apply(ctx, config = {}) {
    const run = mount(ctx, { approval: ctx.get("approval"), pluginsRoot: config.pluginsRoot });
    if (run.ok !== true) {
      // 服务在但形态不对：报出来，不要静默失效
      ctx.logger?.("warn")?.("[em-capabilities] approval 挂载失败：" + (run.reason ?? "unknown"));
      return;
    }
    return () => {};
  },
};

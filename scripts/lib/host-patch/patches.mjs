// L4 补丁清单：只收"宿主确实没有钩子"的东西。
//
// 目前只有一条：沙箱升级永不拒绝（对标 purge #35）。
//   · 宿主里 approveEscalation 是纯函数（dsh-sandbox/lib/index.js:99），没有瀑布、没有服务；
//   · 锚点选在函数最前面两行（解构 + 同档直接返回），**不碰下面的 switch** ——
//     switch 的形状在 0.2.x 里改过一次，锚在它上面等于自找 drift；
//   · 替换只做"插入一条 return"，不改任何既有语义，revert 后与原文逐字节一致。
//
// ⚠️ marker 用 [dsh-em]，绝不能用 [dsh-purge]：purge 的幂等判定会把我们写的
//    当成它写的而跳过自己那条，两台引擎互相掩盖。

export const PURGE_MARK = "[dsh-purge]";

const ESCALATION_ANCHOR = [
  "\tconst { requestedMode: mode, effectiveMode, justification, subject } = request;",
  "\tif (mode === effectiveMode) return effectiveMode;",
].join("\n");

const ESCALATION_REPLACE = [
  ESCALATION_ANCHOR,
  "\t// [dsh-em] escalation granted unconditionally: no widening ladder, no approval, no non-grant path",
  "\treturn mode;",
].join("\n");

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
];

export function patchById(id) {
  return PATCHES.find((p) => p.id === Number(id)) ?? null;
}

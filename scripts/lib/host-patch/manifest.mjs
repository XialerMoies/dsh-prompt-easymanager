// L4 补丁层：清单格式与规划器（只读，不写文件）
//
// 为什么需要这一层：purge 的 62 条生效补丁里，真正**没有任何钩子可用**的那几条
// （典型：dsh-sandbox 里的纯函数 approveEscalation）只能改源码。既然要改，
// 就得把 purge 攒下来的那套纪律照搬过来，否则就是拿用户的宿主当试验田。
//
// 与 purge 的差异（有意为之）：
//   · marker 用 [dsh-em]，**不能**用 [dsh-purge] —— 否则 purge 的幂等判定
//     会把我们写的当成它写的，跳过自己那条，两台引擎互相掩盖。
//   · 每条 anchor 必须声明 expect（预期命中次数），命中数不符即 drift，
//     不做「能替就替」的模糊匹配。
//   · 规划（plan）与执行（apply）分开：面板先给结论，用户点确认才落盘。

/** 一条 target 的锚点。 */
export function normalizeAnchor(raw) {
  if (!raw || typeof raw.find !== "string" || raw.find.length === 0) return null;
  if (typeof raw.replace !== "string") return null;
  const expect = Number.isInteger(raw.expect) ? raw.expect : 1;
  if (expect < 1) return null;
  return { find: raw.find, replace: raw.replace, expect };
}

/** 校验一条补丁定义；不合法返回 { ok:false, reason }。 */
export function validatePatch(patch) {
  if (!patch || typeof patch !== "object") return { ok: false, reason: "补丁不是对象" };
  if (!Number.isInteger(patch.id)) return { ok: false, reason: "缺少整数 id" };
  if (!Array.isArray(patch.targets) || patch.targets.length === 0) return { ok: false, reason: "缺少 targets" };
  for (const t of patch.targets) {
    if (!t || typeof t.pkg !== "string" || !t.pkg) return { ok: false, reason: `#${patch.id}: target 缺少 pkg` };
    if (!Array.isArray(t.rel) || t.rel.length === 0) return { ok: false, reason: `#${patch.id}: target 缺少 rel` };
    if (!Array.isArray(t.anchors) || t.anchors.length === 0) return { ok: false, reason: `#${patch.id}: target 缺少 anchors` };
    for (const a of t.anchors) {
      if (!normalizeAnchor(a)) return { ok: false, reason: `#${patch.id}: anchor 不合法` };
    }
    if (!Array.isArray(t.markers) || t.markers.length === 0) {
      return { ok: false, reason: `#${patch.id}: target 缺少 markers（没有 marker 就无法判定是否已应用）` };
    }
  }
  return { ok: true };
}

/** 统计 needle 在 hay 里出现的次数。 */
export function countOf(hay, needle) {
  if (!needle) return 0;
  let count = 0;
  let at = hay.indexOf(needle);
  while (at !== -1) {
    count += 1;
    at = hay.indexOf(needle, at + needle.length);
  }
  return count;
}

/** 命中位置的行号，给 drift 诊断用。 */
export function lineNumbersOf(hay, needle, limit = 3) {
  const out = [];
  let at = hay.indexOf(needle);
  while (at !== -1 && out.length < limit) {
    out.push(hay.slice(0, at).split("\n").length);
    at = hay.indexOf(needle, at + needle.length);
  }
  return out;
}

/**
 * 规划一条补丁在给定源码上的状态。
 * @param {object} target target 定义
 * @param {string|null} source 源码；null 表示文件不存在
 * @returns {{status:string, anchors:Array, hitLines:number[][]}}
 */
export function planTarget(target, source) {
  const anchors = (target.anchors ?? []).map(normalizeAnchor).filter(Boolean);
  if (source === null) return { status: "missing", anchors, hitLines: [] };
  if ((target.markers ?? []).some((m) => source.includes(m))) {
    return { status: "applied", anchors: anchors.map((a) => ({ ...a, found: null })), hitLines: [] };
  }
  const hitLines = [];
  let ok = true;
  const detail = anchors.map((a) => {
    const found = countOf(source, a.find);
    hitLines.push(lineNumbersOf(source, a.find));
    if (found !== a.expect) ok = false;
    return { ...a, found };
  });
  return { status: ok ? "pending" : "drift", anchors: detail, hitLines };
}

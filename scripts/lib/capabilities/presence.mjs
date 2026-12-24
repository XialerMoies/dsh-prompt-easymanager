// 行在位证明：被 disable 的行自己无法上报，所以每条能力行落一次足迹，
// 由**已加载的**核心行在心跳里汇总。
//
// 判定：seenAt >= bootAt 才算"这一轮启动里加载过"。
// 旧足迹（上次启动写的）留着不删 —— 它正好用来区分"没装/没开"和"装了但没起来"。

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { dshHome } from "./state.mjs";

export function presenceFile() {
  return join(dshHome(), "dsh-prompt-easymanager-rows.json");
}

function readAll() {
  try {
    const parsed = JSON.parse(readFileSync(presenceFile(), "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * 记一次"我加载了"。
 * @param {string} id 行 id
 * @param {object} [detail] 不含用户数据的小字段
 */
export function writePresence(id, detail = {}) {
  if (typeof id !== "string" || !id) return false;
  const file = presenceFile();
  const next = { ...readAll(), [id]: { at: new Date().toISOString(), ...detail } };
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const tmp = file + "." + process.pid + ".tmp";
    writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: "utf8", mode: 0o600 });
    renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

/**
 * 汇总行在位情况。
 * @param {string[]} ids 关心的行 id
 * @param {string} bootAt 本次启动时间（ISO）
 * @returns {Array<{id:string, present:boolean, seenAt:string|null, stale:boolean}>}
 */
export function rowsReport(ids, bootAt) {
  const all = readAll();
  const boot = Date.parse(bootAt) || 0;
  return (Array.isArray(ids) ? ids : []).map((id) => {
    const seen = all[id]?.at ?? null;
    const ts = seen ? Date.parse(seen) : 0;
    return {
      id,
      present: Boolean(seen) && ts >= boot,
      seenAt: seen,
      // 有足迹但早于本次启动 = 装了没加载（或被 disable）
      stale: Boolean(seen) && ts < boot,
    };
  });
}

export function clearPresence() {
  try {
    if (!existsSync(presenceFile())) return true;
    writeFileSync(presenceFile(), "{}\n", { encoding: "utf8", mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

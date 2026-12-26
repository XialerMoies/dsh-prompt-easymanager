// L4 补丁层：执行 / 备份 / 回滚 / 审计
//
// 落盘规则（每一条都是 purge 踩过坑换来的）：
//   1. 只在 <pluginsRoot> 下写，越界直接抛。
//   2. 写之前必须备份原文件，备份带 sha256，回滚时按路径还原。
//   3. 原子写：写 .tmp 再 rename —— 半写坏的 lib/index.js 会让宿主直接起不来。
//   4. 目录 0700、文件 0600。
//   5. 每条动作进 audit.jsonl，失败也记。

import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  copyFileSync,
  readdirSync,
  statSync,
  realpathSync,
} from "node:fs";
import * as fs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join, resolve, relative, isAbsolute } from "node:path";
import { planTarget, validatePatch, countOf } from "./manifest.mjs";
import { BOOT_ID, hash, signature, inside, atomicWrite, writeManifest, restoreBackup } from "./recovery.mjs";
import { versionsForPatch } from "./patches.mjs";

export const MARK = "[dsh-em]";

/** sha256 前 16 位，够比对，不作安全用途。 */
export function sha16(text) {
  return createHash("sha256").update(String(text ?? ""), "utf8").digest("hex").slice(0, 16);
}

function assertInside(rootDir, absPath) {
  const rel = relative(resolve(rootDir), resolve(absPath));
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`拒绝写入宿主根目录之外：${absPath}`);
  }
  inside(rootDir, absPath);
}

/**
 * 从任意起点向上找宿主的 @deepseek-ai 目录。
 * 与 index.js 的 dshVersion() 同一走法：<dir>/node_modules/@deepseek-ai/dsh/package.json
 * @param {string} startDir
 * @param {number} maxUp
 * @returns {string|null}
 */
export function resolvePluginsRoot(startDir, maxUp = 8) {
  const explicit = String(process.env.DSH_EM_PLUGINS_ROOT || "").trim();
  if (explicit && existsSync(explicit)) return resolve(explicit);
  for (const root of [process.argv[1] && dirname(process.argv[1]), startDir].filter(Boolean)) {
    let dir = resolve(root);
    for (let up = 0; up < maxUp; up += 1) {
      for (const host of [dir, join(dir, "node_modules", "@deepseek-ai", "dsh")]) {
        try {
          const pkg = JSON.parse(readFileSync(join(host, "package.json"), "utf8"));
          const modules = join(host, "node_modules", "@deepseek-ai");
          if (pkg.name === "@deepseek-ai/dsh" && existsSync(modules)) return modules;
          if (pkg.name === "@deepseek-ai/dsh") {
            const flat = dirname(host);
            const dependency = JSON.parse(readFileSync(join(flat, "dsh-system-prompt", "package.json"), "utf8"));
            if (dependency.name === "@deepseek-ai/dsh-system-prompt") return flat;
          }
        } catch {}
      }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return null;
}

/** Resolve both nested and npm flat dependency layouts. */
export function hostVersion(pluginsRoot) {
  const candidates = [
    join(pluginsRoot, "dsh", "package.json"),
    join(dirname(dirname(pluginsRoot)), "package.json"),
    join(dirname(pluginsRoot), "package.json"),
  ];
  for (const pkg of candidates) {
    try {
      const data = JSON.parse(readFileSync(pkg, "utf8"));
      if (data.name === "@deepseek-ai/dsh" && typeof data.version === "string" && data.version) return data.version;
    } catch {
      /* 试下一个 */
    }
  }
  return null;
}

function rollup(statuses) {
  if (statuses.includes("drift")) return "drift";
  if (statuses.includes("missing")) return "missing";
  if (statuses.includes("pending")) return "pending";
  return "applied";
}

/**
 * 规划：只读，不碰文件。
 * @returns {{id:number|null, name:string, status:string, reason?:string, targets:Array}}
 */
export function planPatch(patch, pluginsRoot) {
  const check = validatePatch(patch);
  if (!check.ok) {
    return { id: patch?.id ?? null, name: patch?.name ?? "", status: "invalid", reason: check.reason, targets: [] };
  }
  const version = hostVersion(pluginsRoot);
  const parts = /^(\d+)\.(\d+)\./.exec(version || "");
  if (patch.id === 1 && patch.name === "ESCALATION_NEVER_REJECT" && parts && (Number(parts[1]) > 0 || Number(parts[2]) >= 3)) {
    return { id: patch.id, name: patch.name, status: "unsupported", reason: "此旧补丁不支持 DSH 0.3 及以上版本，保留宿主实现。已有备份仍可按校验结果恢复。", targets: [] };
  }
  const versions = versionsForPatch(patch);
  if (versions && !versions.includes(version)) {
    return { id: patch.id, name: patch.name, status: "unsupported", reason: "此补丁已验证的 DSH 版本：" + versions.join("、") + "。当前版本不在适配范围内。", targets: [] };
  }
  const targets = patch.targets.map((t) => {
    const abs = join(pluginsRoot, t.pkg, ...t.rel);
    assertInside(pluginsRoot, abs);
    const source = existsSync(abs) ? readFileSync(abs, "utf8") : null;
    const plan = planTarget(t, source);
    const status = plan.status === "missing" && t.optional ? "applied" : plan.status;
    return { pkg: t.pkg, rel: t.rel.join("/"), abs, ...plan, status };
  });
  return { id: patch.id, name: patch.name, status: rollup(targets.map((t) => t.status)), targets };
}

/** 规划一批补丁。 */
export function planAll(patches, pluginsRoot) {
  const plans = patches.map((p) => {
    try {
      return planPatch(p, pluginsRoot);
    } catch (err) {
      return { id: p?.id ?? null, name: p?.name ?? "", status: "invalid", reason: String(err?.message ?? err), targets: [] };
    }
  });
  const tally = plans.reduce((acc, p) => {
    acc[p.status] = (acc[p.status] ?? 0) + 1;
    return acc;
  }, {});
  return { plans, tally };
}

/**
 * 执行一条补丁（只处理 pending 的 target），返回备份目录供回滚。
 * @returns {{id:number|null, applied:boolean, backup:string|null, targets:Array, reason?:string}}
 */
export function applyPatch(patch, options = {}) {
  const pluginsRoot = options.pluginsRoot;
  if (!pluginsRoot) return { id: patch?.id ?? null, applied: false, backup: null, targets: [], reason: "未定位宿主目录" };

  const plan = planPatch(patch, pluginsRoot);
  if (!["pending", "applied"].includes(plan.status)) return { id: plan.id, outcome: "refused", applied: false, backup: null, targets: [], reason: plan.reason || plan.status };
  if (plan.status === "applied") return { id: plan.id, applied: false, backup: null, targets: plan.targets, reason: "已应用" };

  const version = hostVersion(pluginsRoot);
  if (!version) return { id: plan.id, outcome: "refused", applied: false, backup: null, targets: [], reason: "无法确认宿主版本，不能创建可校验的备份" };

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupDir = join(options.backupRoot ?? join(pluginsRoot, "..", "..", "dsh-em-backups"), `${stamp}-${randomUUID()}`);
  mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const io = { ...fs, ...options.io };
  const manifest = { format: "dsh-em-host-backup", version: 1, patchId: patch.id, patchSignature: signature(patch), hostRoot: realpathSync(pluginsRoot), hostVersion: version, bootId: BOOT_ID, createdAt: new Date().toISOString(), status: "preparing", targets: [] };
  const done = [];
  try {
    // Prepare every backup and expected output before the first host write.
    const writes = [];
    for (const t of plan.targets) {
      if (t.status !== "pending") {
        done.push({ pkg: t.pkg, rel: t.rel, action: "skip", reason: t.status });
        continue;
      }
      const target = patch.targets.find((x) => x.pkg === t.pkg && x.rel.join("/") === t.rel);
      const beforeBytes = readFileSync(t.abs);
      const before = beforeBytes.toString("utf8");
      const backupFile = join(backupDir, t.pkg, ...target.rel);
      inside(backupDir, backupFile);
      mkdirSync(dirname(backupFile), { recursive: true, mode: 0o700 });
      copyFileSync(t.abs, backupFile);

      let next = before;
      for (const a of target.anchors) {
        if (countOf(next, a.find) !== (a.expect ?? 1)) throw new Error(`#${patch.id} 锚点在写入阶段失配`);
        next = next.split(a.find).join(a.replace);
      }
      if (!(target.markers ?? []).some((m) => next.includes(m))) throw new Error(`#${patch.id} 替换后找不到 marker`);
      const row = { pkg: t.pkg, rel: t.rel, beforeHash: hash(beforeBytes), afterHash: hash(next), mode: statSync(t.abs).mode & 0o777 };
      if (hash(readFileSync(backupFile)) !== row.beforeHash) throw new Error("备份校验失败");
      manifest.targets.push(row);
      writes.push({ t, next, row, backupFile });
    }
    manifest.status = "prepared";
    writeManifest(backupDir, manifest, io);
    for (const { t, next, row, backupFile } of writes) {
      inside(pluginsRoot, t.abs);
      if (hostVersion(pluginsRoot) !== version || hash(io.readFileSync(t.abs)) !== row.beforeHash) throw new Error("宿主版本或目标在写入前变化，已停止");
      atomicWrite(t.abs, next, row.mode, io);
      done.push({ pkg: t.pkg, rel: t.rel, action: "written", before: row.beforeHash, after: row.afterHash, backupFile });
    }
    manifest.status = "applied";
    writeManifest(backupDir, manifest, io);
  } catch (err) {
    const changed = done.some((d) => d.action === "written");
    manifest.status = changed ? "partial" : "failed";
    try { writeManifest(backupDir, manifest); } catch {}
    return {
      id: patch.id,
      applied: false,
      changed,
      outcome: changed ? "partial" : "failed",
      backup: backupDir,
      targets: done,
      reason: String(err && err.message ? err.message : err),
    };
  }
  return { id: patch.id, applied: done.some((d) => d.action === "written"), changed: done.some((d) => d.action === "written"), outcome: "applied", backup: backupDir, targets: done };
}

/**
 * 用某个备份目录回滚一条补丁涉及的文件。
 * @returns {{id:number|null, restored:string[], reason?:string}}
 */
export function revertPatch(patch, options = {}) {
  const { pluginsRoot, backup } = options;
  if (!pluginsRoot || !backup) return { id: patch?.id ?? null, restored: [], reason: "缺少宿主目录或备份目录" };
  return restoreBackup(patch, { ...options, hostVersion: hostVersion(pluginsRoot), readHostVersion: () => hostVersion(pluginsRoot) });
}

/** 审计：一行一条，失败也记。 */
export function appendAudit(file, entry) {
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
    const prev = existsSync(file) ? readFileSync(file, "utf8") : "";
    writeFileSync(file, prev + line + "\n", { encoding: "utf8", mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

/** 备份占用（字节），给面板显示。 */
export function backupSize(dir) {
  let total = 0;
  const walk = (d) => {
    let names = [];
    try {
      names = readdirSync(d);
    } catch {
      return;
    }
    for (const name of names) {
      const p = join(d, name);
      let st;
      try {
        st = statSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) walk(p);
      else total += st.size;
    }
  };
  walk(dir);
  return total;
}

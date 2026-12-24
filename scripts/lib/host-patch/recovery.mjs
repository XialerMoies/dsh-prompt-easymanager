import * as fs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { dirname, resolve, relative, isAbsolute, join } from "node:path";

export const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const signature = (patch) => hash(JSON.stringify(patch));
export const BOOT_ID = `${process.pid}:${Math.round(Date.now() - process.uptime() * 1000)}`;

export function inside(root, file) {
  const rootPath = fs.realpathSync(root);
  let existing = resolve(file);
  while (!fs.existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
  for (const candidate of [resolve(file), fs.realpathSync(existing)]) {
    const rel = relative(rootPath, candidate);
    if (rel.startsWith("..") || isAbsolute(rel) || (candidate === resolve(file) && rel === "")) throw new Error("路径超出允许目录：" + file);
  }
  return resolve(file);
}

export function atomicWrite(file, bytes, mode = 0o600, io = fs) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    io.writeFileSync(tmp, bytes, { mode });
    io.renameSync(tmp, file);
  } finally { try { if (io.existsSync(tmp)) io.unlinkSync(tmp); } catch {} }
}

export function writeManifest(folder, manifest, io = fs) {
  atomicWrite(join(folder, "manifest.json"), JSON.stringify(manifest, null, 2), 0o600, io);
}

// Validate every file before restoring any. Legacy backups deliberately cannot overwrite files.
export function prepareRevert(patch, { pluginsRoot, backup, backupRoot, hostVersion }) {
  if (backupRoot) inside(backupRoot, backup);
  const manifest = JSON.parse(fs.readFileSync(join(backup, "manifest.json"), "utf8"));
  if (manifest.format !== "dsh-em-host-backup" || manifest.version !== 1 || manifest.patchId !== patch.id || manifest.patchSignature !== signature(patch)) throw new Error("备份与当前补丁不匹配");
  if (manifest.hostRoot !== fs.realpathSync(pluginsRoot)) throw new Error("备份来自另一个宿主目录");
  if (!hostVersion || manifest.hostVersion !== hostVersion) throw new Error("宿主版本已变化或无法确认，拒绝用旧备份覆盖");
  if (!Array.isArray(manifest.targets) || !manifest.targets.length) throw new Error("备份没有目标文件记录");
  const seen = new Set();
  const files = manifest.targets.map((row) => {
    const target = patch.targets.find((t) => t.pkg === row.pkg && t.rel.join("/") === row.rel);
    const key = row.pkg + "/" + row.rel;
    if (!target || seen.has(key)) throw new Error("备份目标清单无效");
    seen.add(key);
    const file = inside(backup, join(backup, target.pkg, ...target.rel));
    const abs = inside(pluginsRoot, join(pluginsRoot, target.pkg, ...target.rel));
    if (!fs.lstatSync(file).isFile() || !fs.lstatSync(abs).isFile()) throw new Error("备份或目标不是普通文件");
    const bytes = fs.readFileSync(file);
    if (hash(bytes) !== row.beforeHash) throw new Error("备份校验失败：" + key);
    const current = hash(fs.readFileSync(abs));
    if (current !== row.beforeHash && current !== row.afterHash) throw new Error("目标文件在补丁后发生变化，拒绝覆盖：" + key);
    return { ...row, key, file, abs, bytes, needsRestore: current !== row.beforeHash };
  });
  return { manifest, files };
}

export function restoreBackup(patch, options) {
  const restored = [], unchanged = [], failed = [];
  let prepared;
  try { prepared = prepareRevert(patch, options); }
  catch (error) { return { id: patch.id, ok: false, outcome: "refused", restored, unchanged, failed, changed: false, reason: "回滚前校验失败：" + error.message }; }
  const io = { ...fs, ...options.io };
  prepared.manifest.revert = { outcome: "restoring", at: new Date().toISOString(), bootId: BOOT_ID, planned: prepared.files.filter((r) => r.needsRestore).map((r) => r.key) };
  try { writeManifest(options.backup, prepared.manifest, io); }
  catch (error) { return { id: patch.id, ok: false, outcome: "failed", restored, unchanged, failed, changed: false, reason: "无法记录回滚准备状态，尚未还原：" + error.message }; }
  for (const row of prepared.files) {
    try {
      inside(options.pluginsRoot, row.abs);
      inside(options.backup, row.file);
      if (options.readHostVersion && options.readHostVersion() !== options.hostVersion) throw new Error("宿主版本在回滚期间变化");
      if (hash(io.readFileSync(row.file)) !== row.beforeHash) throw new Error("备份在回滚期间变化");
      const current = hash(io.readFileSync(row.abs));
      if (current === row.beforeHash) { unchanged.push(row.key); continue; }
      if (current !== row.afterHash) throw new Error("目标在回滚期间变化");
      atomicWrite(row.abs, row.bytes, row.mode, io);
      restored.push(row.key);
    } catch (error) { failed.push({ target: row.key, reason: error.message }); break; }
  }
  const outcome = failed.length ? restored.length ? "partial" : "failed" : restored.length ? "reverted" : "already-reverted";
  prepared.manifest.revert = { outcome, restored, unchanged, failed, changed: restored.length > 0, bootId: BOOT_ID, at: new Date().toISOString() };
  let warning;
  try { writeManifest(options.backup, prepared.manifest, io); } catch { warning = "回滚记录写入失败，原备份仍保留"; }
  return { id: patch.id, ok: !failed.length, outcome, restored, unchanged, failed, changed: restored.length > 0, warning,
    reason: failed.length ? failed.map((r) => `${r.target}：${r.reason}`).join("；") : null };
}

// A killed process may never append audit.jsonl. The pre-write manifest remains evidence.
export function backupOperations(root, pluginsRoot, patches) {
  let folders;
  try { folders = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; }
  return folders.filter((entry) => entry.isDirectory()).flatMap((entry) => {
    try {
      const backup = inside(root, join(root, entry.name));
      const m = JSON.parse(fs.readFileSync(join(backup, "manifest.json"), "utf8"));
      const patch = patches.find((p) => p.id === m.patchId);
      if (!patch || m.format !== "dsh-em-host-backup" || m.version !== 1 || m.hostRoot !== fs.realpathSync(pluginsRoot) || m.patchSignature !== signature(patch)) return [];
      const interrupted = ["preparing", "prepared"].includes(m.status) || m.revert?.outcome === "restoring";
      const changed = m.revert ? m.revert.changed === true || (m.revert.outcome === "restoring" && (m.revert.planned ?? []).some((key) => {
        const row = m.targets.find((t) => t.pkg + "/" + t.rel === key);
        return row && hash(fs.readFileSync(inside(pluginsRoot, join(pluginsRoot, row.pkg, row.rel)))) === row.beforeHash;
      })) : (m.targets ?? []).some((row) => hash(fs.readFileSync(inside(pluginsRoot, join(pluginsRoot, row.pkg, row.rel)))) === row.afterHash);
      return [{ hostRoot: resolve(pluginsRoot), action: m.revert ? "revert" : "apply", outcome: interrupted ? "partial" : m.revert?.outcome ?? m.status,
        at: m.revert?.at ?? m.createdAt, bootId: m.revert?.bootId ?? m.bootId, backup, changed, reason: interrupted ? "上次操作未完成，请核对备份和目标文件后恢复。" : null }];
    } catch { return []; }
  });
}

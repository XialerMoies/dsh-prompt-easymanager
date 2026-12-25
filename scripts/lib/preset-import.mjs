import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync, rmSync, rmdirSync, lstatSync } from "node:fs";
import { join, resolve, relative, isAbsolute, dirname } from "node:path";
import { validateBundle, validPromptId } from "./preset-transfer.mjs";
import { withDataLockSync } from "./data-lock.mjs";

const PROMPT_CHOICES = ["new", "rename", "reuse", "skip", "overwrite"];
const SECTION_CHOICES = ["new", "reuse", "skip", "overwrite"];
const samePrompt = (a, b) => (a.position || "ordered") === (b.position || "ordered") && ["name", "description", "category", "mode", "order", "text"].every((key) => a[key] === b[key]);
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const refs = (state, predicate) => Object.entries(state.presets).filter(([, p]) => predicate(p)).map(([id, p]) => ({ id, name: p.name, active: state.global?.presetId === id || Object.values(state.assignments ?? {}).includes(id) }));

export function validateImportStorage(paths, library) {
  if (!paths?.catalog || !paths?.state) throw new Error("缺少事务存储路径");
  for (const [path, label] of [[paths.catalog, "提示词目录"], [paths.state, "状态文件"]]) {
    if (!existsSync(path)) continue;
    let value;
    try { value = JSON.parse(readFileSync(path, "utf8")); } catch { throw new Error(`${label}损坏或不可读取，请先修复，导入未执行。`); }
    if (!value || typeof value !== "object" || Array.isArray(value) ||
      (path === paths.catalog && !Array.isArray(value.prompts))) throw new Error(`${label}格式不正确，导入未执行。`);
    if (path === paths.state) {
      for (const key of ["presets", "assignments", "sectionOverrides", "global"]) {
        if (value[key] != null && (typeof value[key] !== "object" || Array.isArray(value[key]))) throw new Error(`状态文件的 ${key} 格式不正确，导入未执行。`);
      }
    }
  }
  const loaded = library.reload();
  if (existsSync(paths.catalog) && loaded?.errors?.length) throw new Error("本地提示词库存在错误，请先修复：" + loaded.errors.join("；"));
}

function uniqueName(name, presets) {
  const used = new Set(Object.values(presets).map((p) => p.name));
  if (!used.has(name)) return name;
  const base = name.slice(0, 180);
  for (let n = 2; ; n++) if (!used.has(`${base}（导入 ${n}）`)) return `${base}（导入 ${n}）`;
}

// Pure planning: no imported data is written here, including conflict choices.
export function planPresetImport(bundle, state, library, options = {}) {
  validateBundle(bundle);
  const incoming = bundle.preset;
  const requestedName = options.name ?? incoming.name;
  if (typeof requestedName !== "string" || !requestedName.trim() || requestedName.length > 200 || /[\r\n\u0000]/.test(requestedName)) throw new Error("请输入有效的预设名称（最多 200 字符，不能换行）");
  const choices = options.choices ?? {};
  if (!choices || typeof choices !== "object" || Array.isArray(choices)) throw new Error("冲突选择格式不正确");
  for (const [key, allowed, values] of [["prompts", PROMPT_CHOICES, incoming.prompts.map((p) => p.id)], ["sections", SECTION_CHOICES, Object.keys(incoming.sectionOverrides)]]) {
    const group = choices[key] ?? {};
    if (!group || typeof group !== "object" || Array.isArray(group)) throw new Error("冲突选择必须是对象");
    for (const [id, value] of Object.entries(group)) if (!values.includes(id) || !allowed.includes(value)) throw new Error(`未知的冲突选择：${id}`);
  }
  const localPrompts = library.raw().map((entry) => library.portable(entry.id));
  const existing = new Map(localPrompts.map((p) => [p.id.toLowerCase(), p]));
  if (existing.size !== localPrompts.length) throw new Error("本地提示词 id 存在大小写冲突，请先整理提示词库");
  const reserved = new Set([...existing.keys(), ...incoming.prompts.map((p) => p.id.toLowerCase()), ...Object.values(state.presets).flatMap((p) => p.prompts.map((id) => id.toLowerCase()))]);
  const writes = [];
  const promptRows = incoming.prompts.map((p) => {
    const local = existing.get(p.id.toLowerCase());
    const conflict = Boolean(local) && !samePrompt(local, p);
    const options = !local ? ["new", "skip"] : conflict ? ["rename", "reuse", "skip", "overwrite"] : ["reuse", "skip"];
    const action = choices.prompts?.[p.id] ?? (conflict ? "rename" : local ? "reuse" : "new");
    if (!options.includes(action)) throw new Error(`个人提示词「${p.id}」不支持所选处理方式`);
    let targetId = local?.id ?? p.id;
    if (action === "rename") {
      const base = p.id.slice(0, 80) + "-imported";
      targetId = base;
      for (let n = 2; reserved.has(targetId.toLowerCase()); n++) targetId = `${base}-${n}`;
      if (!validPromptId(targetId)) throw new Error("无法生成有效的另存 id");
      reserved.add(targetId.toLowerCase());
    }
    if (["new", "rename", "overwrite"].includes(action)) writes.push({ ...p, id: targetId });
    return { id: p.id, name: p.name, conflict, action, options, targetId, incoming: p, local: local ?? null,
      affectedPresets: refs(state, (preset) => preset.prompts.includes(targetId)) };
  });
  const sectionWrites = {};
  const sectionRows = Object.entries(incoming.sectionOverrides).map(([name, value]) => {
    const local = state.sectionOverrides?.[name];
    const conflict = Boolean(local) && local.text !== value.text;
    const options = !local ? ["new", "skip"] : conflict ? ["reuse", "skip", "overwrite"] : ["reuse", "skip"];
    const action = choices.sections?.[name] ?? (conflict ? "reuse" : local ? "reuse" : "new");
    if (!options.includes(action)) throw new Error(`系统改写「${name}」不支持所选处理方式`);
    if (action === "new" || action === "overwrite") sectionWrites[name] = value;
    return { name, conflict, action, options, incoming: value, local: local ?? null,
      affectedPresets: refs(state, (preset) => (preset.selection?.listed ?? []).includes(name)) };
  });
  const selection = structuredClone(incoming.selection);
  selection.sections = {};
  const skippedSections = new Set(sectionRows.filter((r) => r.action === "skip").map((r) => r.name));
  selection.listed = selection.listed.filter((name) => !skippedSections.has(name));
  const name = uniqueName(requestedName.trim(), state.presets);
  const warnings = [];
  let controls = incoming.controls ? structuredClone(incoming.controls) : undefined;
  if (controls) {
    if (controls.version === 1 && controls.generatorVersion === 1) {
      for (const [position, ref] of Object.entries(controls.bindings)) {
        const row = promptRows.find((row) => row.id === ref.id);
        if (!row || row.action === "skip") { delete controls.bindings[position]; controls.mode = "custom"; }
        else ref.id = row.targetId;
      }
      warnings.push("包含工作方式与身份设置；手改或复用不同正文后显示为自定义，不会自动覆盖正文。");
    } else warnings.push("包含暂不支持的设置版本，原数据和所选正文会保留；常用设置只读。");
  }
  if (incoming.prompts.some((p) => ["head", "tail"].includes(p.position))) warnings.push("包含头尾提示词：需要支持格式 3 的插件；完整提示词模式下不注入，实际顺序需在会话中核对。");
  if (name !== requestedName.trim()) warnings.push("预设重名，将另存并保留现有预设。");
  if (sectionRows.some((r) => r.conflict && r.action === "reuse")) warnings.push("保留本地改写时，新预设会使用本地正文，与文件中的正文可能不同。");
  if (promptRows.some((r) => r.action === "overwrite") || sectionRows.some((r) => r.action === "overwrite")) warnings.push("覆盖的是共享正文，会影响下方列出的现有预设；标有“正在使用”的预设可能立即受影响。");
  const requiresAcknowledgement = promptRows.concat(sectionRows).some((r) => r.action === "overwrite" || (r.action === "new" && r.affectedPresets.length > 0));
  if (promptRows.concat(sectionRows).some((r) => r.action === "new" && r.affectedPresets.length > 0)) warnings.push("已有预设引用了即将新增的提示词或改写 tag；新增共享正文也可能改变这些预设的实际效果。");
  // Categorize the source file, including disabled or skipped managed bodies.
  const managedIds = new Set(incoming.controls?.version === 1 && incoming.controls?.generatorVersion === 1
    ? Object.values(incoming.controls.bindings).map((ref) => ref.id) : []);
  const managedBodies = promptRows.filter((row) => managedIds.has(row.id)).length;
  const preview = {
    name, requestedName, originalName: incoming.name, note: incoming.note ?? "", formatVersion: bundle.version,
    dshVersion: bundle.dshVersion ?? null, prompts: promptRows.length, rewrites: sectionRows.length,
    personalPrompts: promptRows.length - managedBodies, managedBodies, hasControls: Boolean(incoming.controls),
    promptRows, sectionRows, selection, warnings, requiresAcknowledgement,
    conflicts: { name: name !== requestedName.trim(), prompts: promptRows.filter((r) => r.conflict), sections: sectionRows.filter((r) => r.conflict) },
    // First-run defaults may be synthesized on each read; their creation time is not an import conflict.
    revision: digest({ presets: Object.fromEntries(Object.entries(state.presets).map(([id, p]) => [id, { name: p.name, prompts: p.prompts, selection: p.selection, note: p.note, controls: p.controls }])), overrides: state.sectionOverrides, global: state.global, assignments: state.assignments, localPrompts, bundle }),
  };
  preview.planToken = digest({ revision: preview.revision, name, prompts: promptRows.map((r) => [r.id, r.action, r.targetId]), sections: sectionRows.map((r) => [r.name, r.action]) });
  const result = {
    preset: { name, renamed: name !== incoming.name, originalName: incoming.name },
    prompts: promptRows.map(({ id, targetId, name, action }) => ({ id, targetId, name, action })),
    sections: sectionRows.map(({ name, action }) => ({ name, action })),
  };
  const disabledBodies = new Set(controls?.version === 1 && controls?.generatorVersion === 1
    ? Object.values(controls.bindings).filter((ref) => controls.enabled === false || ref.selected === false).map((ref) => ref.id) : []);
  return { preview, writes, sectionWrites, selection, controls, promptIds: promptRows.filter((r) => r.action !== "skip" && !disabledBodies.has(r.targetId)).map((r) => r.targetId), result };
}

function inside(root, path) {
  const rel = relative(resolve(root), resolve(path));
  if (rel.startsWith("..") || isAbsolute(rel) || rel === "") throw new Error("提示词文件路径越界，导入已停止");
  return path;
}

// Roll back bytes, not normalized state. The journal survives failures that cannot be restored.
export function commitPresetImport(plan, options) {
  return withDataLockSync(options.paths.state, () => commitLockedImport(plan, options));
}
function commitLockedImport(plan, { paths, store, library, commit, io = {} }) {
  if (!paths?.catalog || !paths?.prompts || !paths?.state) throw new Error("缺少事务存储路径，导入未执行");
  const fs = { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync, rmSync, rmdirSync, lstatSync, ...io };
  const newDirectory = !fs.existsSync(paths.prompts);
  const targets = new Set([paths.catalog, paths.state]);
  const raw = store.raw();
  for (const p of plan.writes) {
    targets.add(inside(paths.prompts, join(paths.prompts, `${p.id}.md`)));
    const old = raw.find((entry) => entry.id === p.id);
    if (p.mode === "none" && old?.file) targets.add(inside(paths.prompts, resolve(paths.prompts, old.file)));
  }
  // Complete reads and validation before creating a journal or changing library files.
  const snapshots = [...targets].map((path) => {
    const exists = fs.existsSync(path);
    if (exists && !fs.lstatSync(path).isFile()) throw new Error(`目标不是普通文件：${path}`);
    return { path, exists, bytes: exists ? fs.readFileSync(path) : null };
  });
  const root = join(dirname(paths.state), "dsh-prompt-easymanager", "import-recovery");
  const journal = inside(root, join(root, randomUUID()));
  fs.mkdirSync(journal, { recursive: true, mode: 0o700 });
  try {
    snapshots.forEach((entry, index) => { if (entry.exists) fs.writeFileSync(join(journal, `${index}.bak`), entry.bytes, { mode: 0o600 }); });
    fs.writeFileSync(join(journal, "manifest.json"), JSON.stringify(snapshots.map(({ path, exists }, index) => ({ path, exists, backup: exists ? `${index}.bak` : null }))), { mode: 0o600 });
  } catch (error) {
    try { fs.rmSync(journal, { recursive: true, force: true }); } catch { /* Keep any recoverable backup. */ }
    throw new Error("创建恢复资料失败，尚未导入：" + error.message);
  }
  try {
    fs.mkdirSync(paths.prompts, { recursive: true });
    if (!fs.existsSync(paths.catalog)) fs.writeFileSync(paths.catalog, JSON.stringify({ version: 1, prompts: [] }), "utf8");
    for (const prompt of plan.writes) {
      const result = store.save(prompt);
      if (!result.ok) throw new Error(result.error);
    }
    commit();
    const loaded = library.reload();
    if (loaded?.errors?.length) throw new Error("导入后提示词库校验失败：" + loaded.errors.join("；"));
  } catch (error) {
    const errors = [];
    for (const entry of snapshots.reverse()) {
      const tmp = `${entry.path}.import-restore-${randomUUID()}.tmp`;
      try {
        if (entry.exists) {
          fs.writeFileSync(tmp, entry.bytes);
          fs.renameSync(tmp, entry.path);
        } else if (fs.existsSync(entry.path)) fs.unlinkSync(entry.path);
      } catch (restoreError) {
        errors.push(restoreError.message);
      } finally {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* Original backup remains. */ }
      }
    }
    try { library.reload(); } catch (reloadError) { errors.push(reloadError.message); }
    if (newDirectory) { try { fs.rmdirSync(paths.prompts); } catch { /* Never recursively delete possibly unrelated files. */ } }
    if (!errors.length) {
      try { fs.rmSync(journal, { recursive: true, force: true }); } catch { /* Noncritical cleanup. */ }
    }
    return { ok: false, rolledBack: !errors.length, recoveryPath: errors.length ? journal : null, error: String(error.message ?? error), restoreErrors: errors };
  }
  let cleanupWarning = null;
  try { fs.rmSync(journal, { recursive: true, force: true }); } catch { cleanupWarning = `导入成功，临时恢复资料未清理：${journal}`; }
  return { ok: true, cleanupWarning };
}

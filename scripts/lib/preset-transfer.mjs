// Data-only Markdown. V2 keeps editable bodies outside metadata; V1 remains readable.
import { validateControls } from "./preset-controls.mjs";
export const MAX_BYTES = 1024 * 1024;
const FORMAT = "dsh-prompt-preset";
const FORBIDDEN = new Set(["__proto__", "prototype", "constructor"]);
const record = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clean = (v, fallback = "") => typeof v === "string" ? v : fallback;

export function validPromptId(id) {
  return typeof id === "string" && id.length <= 100 && /^[a-z0-9][a-z0-9._-]*$/i.test(id) &&
    !/[. ]$/.test(id) && !FORBIDDEN.has(id) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(id);
}

function validTag(name) {
  return typeof name === "string" && name.length > 0 && name.length <= 250 &&
    !/[\r\n\u0000]/.test(name) && !FORBIDDEN.has(name);
}

function checkString(value, label, max = MAX_BYTES) {
  if (typeof value !== "string" || value.length > max || value.includes("\u0000")) throw new Error(`${label}格式不正确`);
}

export function validateBundle(data) {
  if (!record(data) || data.format !== FORMAT) throw new Error("不是 dsh 提示词预设文件");
  if (![1, 2, 3, 4].includes(data.version)) throw new Error(`不支持的预设格式版本：${String(data.version)}（支持 1、2、3、4）`);
  if (data.dshVersion != null) checkString(data.dshVersion, "DSH 版本", 100);
  const p = data.preset;
  if (!record(p) || !Array.isArray(p.prompts) || !record(p.sectionOverrides)) throw new Error("预设内容缺失");
  checkString(p.name, "预设名称", 200);
  if (!p.name.trim()) throw new Error("预设名称不能为空");
  if (/[\r\n]/.test(p.name)) throw new Error("预设名称不能换行");
  if (p.note != null) checkString(p.note, "预设说明");
  if (p.controls != null) {
    if (data.version < 4) throw new Error("常用设置需要格式版本 4");
    validateControls(p.controls);
    if (p.controls.version === 1 && p.controls.generatorVersion === 1 && Object.values(p.controls.bindings).some((ref) => !validPromptId(ref.id))) throw new Error("常用设置正文 id 不正确");
  }
  if (p.prompts.length > 256 || Object.keys(p.sectionOverrides).length > 512) throw new Error("预设条目过多");
  const ids = new Set();
  for (const prompt of p.prompts) {
    if (!record(prompt) || !validPromptId(prompt.id)) throw new Error("预设中的个人提示词 id 格式不正确");
    if (ids.has(prompt.id.toLowerCase())) throw new Error(`预设中的个人提示词 id 重复：${prompt.id}`);
    ids.add(prompt.id.toLowerCase());
    checkString(prompt.text, `个人提示词「${prompt.id}」正文`);
    checkString(prompt.name, "个人提示词名称", 200);
    if (!prompt.name.trim()) throw new Error(`个人提示词「${prompt.id}」名称不能为空`);
    if (/[\r\n]/.test(prompt.name)) throw new Error("个人提示词名称不能换行");
    if (!["append", "none"].includes(prompt.mode)) throw new Error(`个人提示词「${prompt.id}」模式不支持`);
    if (prompt.position != null && !["ordered", "head", "tail"].includes(prompt.position)) throw new Error("个人提示词注入位置不正确");
    if (data.version < 3 && ["head", "tail"].includes(prompt.position)) throw new Error("头尾提示词需要格式版本 3，不能以旧格式导入");
    if (!Number.isFinite(prompt.order)) throw new Error(`个人提示词「${prompt.id}」order 必须是有限数字`);
    if (prompt.description != null) checkString(prompt.description, "个人提示词说明");
    if (prompt.category != null) checkString(prompt.category, "个人提示词分类", 200);
    if (prompt.mode === "none" && prompt.text !== "") throw new Error(`个人提示词「${prompt.id}」停用模式不能保存非空正文`);
  }
  for (const [name, override] of Object.entries(p.sectionOverrides)) {
    if (!validTag(name) || !record(override) || (override.action != null && override.action !== "replace")) throw new Error(`系统提示词改写「${name}」格式不正确`);
    checkString(override.text, `系统提示词改写「${name}」正文`);
    for (const key of ["original", "originalHash", "savedAt"]) if (override[key] != null) checkString(override[key], `系统改写 ${key}`);
    if (override.acceptedDrift != null && typeof override.acceptedDrift !== "boolean") throw new Error("改写漂移标记必须是布尔值");
  }
  if (!record(p.selection)) throw new Error("预设缺少 tag 选择");
  for (const key of ["listed", "excluded", "known"]) {
    const values = p.selection[key];
    if (!Array.isArray(values) || values.length > 1024 || values.some((name) => !validTag(name)) || new Set(values).size !== values.length) throw new Error(`预设 tag ${key} 必须是不重复的名称数组`);
  }
  if (p.selection.sections != null && (!record(p.selection.sections) || Object.keys(p.selection.sections).length)) throw new Error("改写正文必须独立保存，不能藏在 tag 选择中");
  return data;
}

function fenced(info, text) {
  const longest = (text.match(/`+/g) || []).reduce((max, value) => Math.max(max, value.length), 2);
  const fence = "`".repeat(longest + 1);
  return `${fence}${info}\n${text}\n${fence}`;
}

function fencedBlocks(text) {
  const result = [];
  const open = /^(`{3,})([^\r\n]*)\r?\n/gm;
  let match;
  while ((match = open.exec(text))) {
    const close = new RegExp("^`{" + match[1].length + ",}[ \\t]*(?:\\r?$)", "gm");
    close.lastIndex = open.lastIndex;
    const end = close.exec(text);
    if (!end) throw new Error("预设文件内容不完整：文本块未闭合");
    result.push({ info: match[2].trim(), text: text.slice(open.lastIndex, end.index).replace(/\r?\n$/, "") });
    open.lastIndex = close.lastIndex;
  }
  return result;
}

export function serializePresetBundle({ preset, prompts = [], sectionOverrides = {}, dshVersion = null }) {
  if (!record(preset)) throw new Error("缺少预设");
  if (prompts.some((p) => p.position != null && !["ordered", "head", "tail"].includes(p.position))) throw new Error("个人提示词注入位置不正确");
  const data = {
    format: FORMAT, version: preset.controls ? 4 : prompts.some((p) => ["head", "tail"].includes(p.position)) ? 3 : 2, dshVersion: dshVersion || null,
    preset: {
      name: clean(preset.name, "未命名预设"), note: clean(preset.note),
      ...(preset.controls ? { controls: structuredClone(preset.controls) } : {}),
      selection: preset.selection || { listed: [], excluded: [], sections: {}, known: [] },
      prompts: prompts.map((p) => ({ id: p.id, name: clean(p.name, p.id), description: clean(p.description), category: clean(p.category, "other"), mode: clean(p.mode, "append"), order: Number.isFinite(p.order) ? p.order : 100, text: clean(p.text), ...(["head", "tail"].includes(p.position) ? { position: p.position } : {}) })),
      sectionOverrides: Object.fromEntries(Object.entries(sectionOverrides).map(([name, v]) => [name, { action: "replace", text: clean(v?.text), original: clean(v?.original), originalHash: clean(v?.originalHash), savedAt: clean(v?.savedAt), acceptedDrift: v?.acceptedDrift === true }])),
    },
  };
  validateBundle(data);
  const manifest = structuredClone(data);
  const bodies = [];
  manifest.preset.prompts.forEach((p, index) => {
    const block = `prompt-${index + 1}`;
    bodies.push(`## 个人提示词：${p.name}\n\n${fenced("text dsh-prompt-body:" + block, p.text)}`);
    delete p.text; p.textBlock = block;
  });
  Object.entries(manifest.preset.sectionOverrides).forEach(([name, v], index) => {
    const block = `rewrite-${index + 1}`;
    bodies.push(`## 系统提示词改写：${name}\n\n${fenced("text dsh-prompt-body:" + block, v.text)}`);
    delete v.text; v.textBlock = block;
  });
  const markdown = [
    `# ${data.preset.name}`, "", `DSH 提示词预设备份（格式版本 ${data.version}）。导入后不会自动启用。`, "",
    "可直接修改下方个人提示词和改写的正文文本块；请保留文本块围栏和 dsh-prompt-body 标识。名称、分类、order 和 tag 在元数据中修改。", "",
    "此文件只保存数据，不会执行 Markdown、代码块或命令。格式版本与插件版本是两回事；新版支持读取旧版格式 1、2、3；常用设置需要格式 4。手改正文后显示为自定义，不自动重新生成。", "",
    "## 预设元数据", "", fenced("json dsh-prompt-easymanager", JSON.stringify(manifest, null, 2)), "", ...bodies, "",
  ].join("\n");
  if (Buffer.byteLength(markdown, "utf8") > MAX_BYTES) throw new Error("导出文件超过 1 MB，无法完整导入，请减少预设内容");
  return markdown;
}

export function parsePresetBundle(markdown) {
  if (typeof markdown !== "string") throw new Error("预设文件必须是 Markdown 文本");
  if (Buffer.byteLength(markdown, "utf8") > MAX_BYTES) throw new Error("文件太大（最大 1 MB）");
  const blocks = fencedBlocks(markdown.replace(/^\uFEFF/, ""));
  const manifests = blocks.filter((b) => b.info === "json dsh-prompt-easymanager");
  if (manifests.length !== 1) throw new Error(manifests.length ? "预设文件含多份元数据，无法确定导入内容" : "不是 dsh 提示词预设文件");
  let data;
  try { data = JSON.parse(manifests[0].text); } catch { throw new Error("预设元数据不是合法 JSON，请检查文件是否损坏"); }
  if (![1, 2, 3, 4].includes(data?.version)) throw new Error(`不支持的预设格式版本：${String(data?.version)}（支持 1、2、3、4）`);
  if (data.version >= 2) {
    const bodies = new Map();
    for (const b of blocks.filter((b) => b.info.startsWith("text dsh-prompt-body:"))) {
      const id = b.info.slice("text dsh-prompt-body:".length);
      if (bodies.has(id)) throw new Error(`正文文本块标识重复：${id}`);
      bodies.set(id, b.text);
    }
    const consumed = new Set();
    const values = [...(Array.isArray(data.preset?.prompts) ? data.preset.prompts : []), ...Object.values(record(data.preset?.sectionOverrides) ? data.preset.sectionOverrides : {})];
    for (const value of values) {
      if (!record(value) || !bodies.has(value.textBlock) || consumed.has(value.textBlock)) throw new Error("正文文本块缺失或引用重复，请检查 dsh-prompt-body 标识");
      if (Object.hasOwn(value, "text")) throw new Error("正文有两份来源，请只修改正文文本块");
      consumed.add(value.textBlock); value.text = bodies.get(value.textBlock); delete value.textBlock;
    }
    if (consumed.size !== bodies.size) throw new Error("文件中有未被元数据引用的正文文本块");
  }
  return validateBundle(data);
}

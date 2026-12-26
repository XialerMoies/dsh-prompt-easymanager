import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

let checks = 0;
const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
const routes = Object.fromEntries(["EDIT", "GLOBAL", "SECTIONS", "PRESETS", "RELOAD", "STATE", "ASSIGN"].map((name) => ["ROUTE_" + name, "/" + name.toLowerCase()]));
function fixture() {
  let factory;
  const calls = [], waiting = [];
  const state = {
    mountedRef: { current: true }, sectionsRequestRef: { current: 0 }, sectionsStateRef: { current: null },
    transferBusyRef: { current: false }, transferRequestRef: { current: 0 },
    enabledDraft: false, presetSelection: { listed: [], excluded: [], known: [], sections: {} }, sections: null,
    notices: [], sectionNotices: [],
  };
  for (const name of ["List", "Err", "EnabledDraft", "Sections", "SectionsBusy", "PresetsData", "PresetDraft", "PresetSelection", "PresetsBusy", "Busy", "Edit", "Renaming", "RenameDraft", "ImportPreview", "TransferBusy", "TransferError", "ImportResult"]) {
    const field = name[0].toLowerCase() + name.slice(1);
    state["set" + name] = (value) => { state[field] = typeof value === "function" ? value(state[field]) : value; };
  }
  state.flash = (text) => state.notices.push(text);
  state.showSectionMessage = (text) => state.sectionNotices.push(text);
  runInNewContext(readFileSync(new URL("../client.editor.actions.js", import.meta.url), "utf8"), {
    window: { __ModuleLoader__: { load: (registration) => { factory = registration.factory; } } },
    fetch(url, options) {
      calls.push({ url, method: options.method, body: options.body ? JSON.parse(options.body) : undefined });
      return new Promise((resolve) => waiting.push({ url, respond(body, status = 200) { resolve({ ok: status < 400, status, json: async () => body }); } }));
    },
  });
  const actions = factory().create({ route: routes }).createActions(() => state);
  const respond = (body, status) => { const next = waiting.shift(); assert(next, "expected a pending request"); next.respond(body, status); };
  const settleReads = async () => {
    for (let i = 0; i < 8; i++) {
      await Promise.resolve();
      for (const next of waiting.splice(0)) next.respond(next.url === "/edit" ? { enabled: false, prompts: [] } : next.url === "/presets" ? { global: {}, presets: [] } : { outcome: "ok", sections: [] });
    }
  };
  return { state, actions, calls, waiting, respond, settleReads };
}

{
  const f = fixture();
  f.state.editingPresetId = "editing";
  f.state.presetDraft = ["unsaved-body"];
  f.state.renameDraft = "未保存名称";
  f.state.controlsDraft = { unsaved: true };
  const deletion = f.actions.doPreset({ action: "delete", id: "other" });
  f.respond({ ok: true, id: "other" }); await f.settleReads(); await deletion;
  eq(f.state.presetDraft, ["unsaved-body"], "删除另一行预设保留当前编辑草稿");
  eq(f.state.renameDraft, "未保存名称", "删除另一行不清空未保存名称");
  eq(f.state.controlsDraft, { unsaved: true }, "删除另一行不清空常用设置修改");
}

{
  const f = fixture();
  const oldRead = f.actions.loadSections();
  const write = f.actions.applySection("section", "replace", "saved");
  f.waiting[1].respond({ outcome: "ok", pending: [{ name: "section", text: "saved" }] });
  eq(await write, true, "保存返回成功供卡片退出编辑态");
  f.respond({ outcome: "ok", pending: [] }); await oldRead;
  eq(f.state.sections.pending[0].text, "saved", "旧 GET 不覆盖较新的保存结果");
  eq(f.calls.length, 2, "保存使用响应更新，不追加读取竞态");
  eq(f.state.sectionsBusy, false);
}
{
  const f = fixture();
  const read = f.actions.loadSections();
  f.state.mountedRef.current = false;
  f.respond({ outcome: "ok" }); await read;
  eq(f.state.sections, null, "卸载后不再更新段落状态");
}
{
  const f = fixture();
  const first = f.actions.previewImport("markdown");
  eq(await f.actions.previewImport("another"), null, "预览重复点击不重复请求");
  eq(f.calls.length, 1);
  f.respond({ preview: { name: "imported", revision: "r", planToken: "t" } }); await first;
  eq(f.state.importPreview.markdown, "markdown"); eq(f.state.transferBusy, false);
  eq(await f.actions.commitImport({ dirty: true }, false), null, "改名后先更新预览");
  eq(f.calls.length, 1, "未更新的草稿没有写入请求");
}
{
  const f = fixture();
  const preview = { markdown: "file", data: { revision: "old", planToken: "old-token" }, draftName: "name", choices: { prompts: {} } };
  const commit = f.actions.commitImport(preview, true);
  eq(await f.actions.commitImport(preview, true), null, "导入双击只提交一次");
  f.respond({ ok: false, outcome: "preview-stale", error: "changed", preview: { name: "new", revision: "new" } }, 409);
  eq(await commit, null); eq(f.state.importPreview.data.revision, "new", "过期后显示服务器新预览");
  eq(f.state.transferError, "changed"); eq(f.state.transferBusyRef.current, false);
  eq(f.calls.length, 1, "不自动重试覆盖");
}
{
  const f = fixture();
  const commit = f.actions.commitImport({ markdown: "file", data: {}, choices: {}, draftName: "name" }, true);
  f.respond({ ok: true, name: "name" }); await f.settleReads(); await commit;
  eq(f.state.importResult.name, "name"); eq(f.state.importPreview, null);
  eq(f.calls.filter((call) => call.method === "POST").map((call) => call.url), ["/presets"], "导入后只读取刷新，不调用启用动作");
}
{
  const f = fixture();
  const pending = f.actions.toggleEnabled(true, null);
  eq(f.state.enabledDraft, true, "开关乐观更新");
  eq(f.calls[0].body, { enabled: true, presetId: null }, "显式原生选择传递 null 指针");
  f.respond({ error: "preset required" }, 400); await pending;
  eq(f.state.enabledDraft, false, "失败回滚开关显示");
  eq(f.state.err.includes("preset required"), true, "应用错误持续展示，不随成功提示消失");
}
{
  const f = fixture();
  f.state.sections = { availableNative: ["latest-native"] };
  const pending = f.actions.doPreset({ action: "save", name: "new", prompts: [] });
  eq(f.calls[0].body.availableNative, ["latest-native"], "动作读取最新状态，不捕获模型创建时的空状态");
  f.respond({ id: "new" }); await f.settleReads(); await pending;
  eq(f.calls.slice(1).map((call) => call.url).sort(), ["/edit", "/presets", "/sections"], "保存后同步三块数据");
  const failure = f.actions.commitImport({ markdown: "file", data: {}, choices: {}, draftName: "name" }, true);
  f.respond({ ok: false, error: "restore incomplete", recoveryPath: "recovery-folder" }, 500); await failure;
  eq(f.state.transferError.includes("recovery-folder"), true, "恢复失败路径留在导入区域");
}
{
  const f = fixture();
  const pending = f.actions.previewTemplate();
  eq(f.calls[0].url, "/presets?template=delivery", "模板先只读获取内容");
  eq(await f.actions.previewTemplate(), null, "模板读取期间阻止重复点击");
  eq(f.calls.length, 1, "模板重复点击不增加读取请求");
  f.respond({ markdown: "template markdown" });
  for (let i = 0; i < 10 && f.waiting.length === 0; i++) await Promise.resolve();
  eq(f.calls[1].body.action, "import-preview", "模板复用导入预览而非直接写入");
  f.respond({ preview: { name: "template", revision: "r", planToken: "token" } }); await pending;
  eq(f.state.importPreview.source, "template");
  const commit = f.actions.commitImport(f.state.importPreview, false);
  f.respond({ name: "template", result: {} }); await f.settleReads(); await commit;
  eq(f.state.importResult.source, "template");
  eq(f.calls.filter(c => c.method === "POST").map(c => c.body.action), ["import-preview", "import-commit"], "创建后没有偷偷启用模板");
}
{
  const f = fixture();
  const pending = f.actions.previewTemplate();
  f.respond({ error: "template unavailable" }, 404); await pending;
  eq(f.state.transferError, "template unavailable");
  eq(f.state.transferBusyRef.current, false, "模板读取失败后恢复操作能力");
  eq(f.calls.length, 1, "获取失败时没有追加创建请求");
}
for (const id of ["base", "identity", "environment"]) {
  const f = fixture();
  const pending = f.actions.previewTemplate(id);
  eq(f.calls[0].url, "/presets?template=" + id);
  f.respond({ markdown: id + " markdown" });
  for (let i = 0; i < 10 && f.waiting.length === 0; i++) await Promise.resolve();
  eq(f.calls[1].body.action, "import-preview");
  eq(f.calls[1].body.markdown, id + " markdown");
  f.respond({ preview: { name: id, revision: "r", planToken: "token" } }); await pending;
  eq(f.state.importPreview.source, "template", "新模板预览保留来源标记");
  eq(f.calls.length, 2, "选择模板只读取和预览，不直接写入");
}
{
  const f = fixture();
  const pending = f.actions.toggleEnabled(true, "a");
  f.respond({ error: "disk full" }, 500); await pending;
  eq(f.state.enabledDraft, false, "全局应用失败撤回乐观状态");
  eq(f.state.err, "全局使用设置保存失败：disk full", "应用失败保留错误供用户处理");
}
{
  const f = fixture();
  const pending = f.actions.loadApplySessions();
  eq(f.calls[0].url, "/state?review=1", "范围选择只读取会话列表，不默认核对某个会话");
  f.respond({ sessions: [{ id: "s1" }] });
  eq((await pending).sessions, [{ id: "s1" }]);
  const applied = f.actions.applySavedPreset("new-id", "session", "s1");
  eq(f.calls.at(-1).body, { sessionId: "s1", presetId: "new-id" });
  eq(await f.actions.applySavedPreset("new-id", "global"), null, "应用时防止重复写入");
  f.respond({ ok: true }); await f.settleReads();
  eq((await applied).ok, true);
  eq(f.calls.filter(c => c.method === "POST").map(c => c.url), ["/assign"], "指定会话不改变全局范围");
}
{
  const f = fixture();
  const pending = f.actions.applySavedPreset("p", "global");
  eq(f.calls[0].body, { enabled: true, presetId: "p" });
  f.respond({ error: "write failed" }, 500);
  await assert.rejects(pending, /write failed/); checks++;
  const retry = f.actions.applySavedPreset("p", "global");
  eq(f.calls.length, 2, "失败后允许重试应用");
  f.respond({ ok: true }); await f.settleReads(); await retry;
}
{
  const f = fixture();
  f.state.setEditingPresetId = value => { f.state.editingPresetId = value; };
  const pending = f.actions.commitImport({ markdown: "file", data: {}, choices: {}, draftName: "Imported" }, true);
  f.respond({ ok: true, id: "imported", name: "Imported" });
  for (let i = 0; i < 12 && !f.waiting.some(r => r.url === "/presets"); i++) await Promise.resolve();
  for (const next of f.waiting.splice(0)) next.respond(next.url === "/presets" ? { global: {}, presets: [{ id: "imported", name: "Imported", prompts: ["a"], selection: {} }] } : {});
  await pending;
  eq(f.state.editingPresetId, "imported", "导入完成后直接选择新预设");
  eq(f.state.presetDraft, ["a"]);
  eq(f.calls.filter(c => c.method === "POST").map(c => c.url), ["/presets"], "导入打开后仍不自动应用");
}
console.log(`编辑器请求状态测试：${checks} 通过`);

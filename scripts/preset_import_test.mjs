import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPromptLibrary, createPromptStore } from "./lib/prompt-library.mjs";
import { planPresetImport, commitPresetImport } from "./lib/preset-import.mjs";
import { parsePresetBundle, serializePresetBundle } from "./lib/preset-transfer.mjs";
import { capturePreset, presetId } from "./lib/presets.mjs";
import { handlePresets } from "./lib/routes/presets.mjs";
const folders = [];
let count = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); count++; };
const selection = { listed: ["harness:identity"], excluded: ["tool:bash"], known: ["harness:identity", "tool:bash"], sections: {} };
const personal = (id, text = "文件正文") => ({ id, name: id, description: "", category: "domain", mode: "append", order: 950, text });
const rewrite = (text) => ({ action: "replace", text, original: "原文", originalHash: "abc", savedAt: "", acceptedDrift: false });
const bundle = (prompts = [personal("same")]) => ({ format: "dsh-prompt-preset", version: 1, preset: { name: "已有预设", note: "测试说明", selection, prompts, sectionOverrides: { "harness:identity": rewrite("文件改写") } } });
const wrap = (data) => "```json dsh-prompt-easymanager\n" + JSON.stringify(data) + "\n```\n";

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "em-import-")); folders.push(home);
  const prompts = join(home, "prompts"); mkdirSync(prompts);
  const paths = { prompts, catalog: join(prompts, "catalog.json"), state: join(home, "state.json") };
  writeFileSync(paths.catalog, '{"version":1,"extra":"preserve","prompts":[]}\n');
  const store = createPromptStore({ catalogPath: paths.catalog, baseDir: paths.prompts });
  store.save(personal("same", "本地正文"));
  const state = { presets: { existing: capturePreset({ name: "已有预设", prompts: ["same"], selection }) }, sectionOverrides: { "harness:identity": rewrite("本地改写") }, global: { enabled: false, presetId: "existing" }, assignments: { sessionA: "existing", sessionB: null }, capabilities: { approvalGrant: false } };
  writeFileSync(paths.state, JSON.stringify(state, null, 3));
  const library = createPromptLibrary({ catalogPath: paths.catalog, baseDir: paths.prompts });
  let syncs = 0;
  const deps = {
    PRESETS_PATH: "/api/prompt-easymanager/presets", ctx: {}, transferPaths: paths, jsonOf: (body, status = 200) => Response.json(body, { status }),
    readState: () => JSON.parse(readFileSync(paths.state, "utf8")),
    writeState: (patch) => { writeFileSync(paths.state, JSON.stringify({ ...deps.readState(), ...patch })); return { ok: true }; },
    libraryOf: () => library, storeOf: () => store, parsePresetBundle, serializePresetBundle, capturePreset, presetId,
    syncInjector: () => { syncs++; }, diag: {}, dshVersion: () => "fixture",
  };
  const request = async (body) => {
    const response = await handlePresets({ method: "POST", json: async () => body }, new URL("http://x" + deps.PRESETS_PATH), deps);
    return { status: response.status, data: await response.json() };
  };
  const preview = (data, options = {}) => request({ action: "import-preview", markdown: wrap(data), ...options });
  const commit = async (data, options = {}, approved) => {
    const p = approved ?? (await preview(data, options)).data.preview;
    return request({ action: "import-commit", markdown: wrap(data), revision: p.revision, planToken: p.planToken, acknowledgeSharedChanges: p.requiresAcknowledgement, ...options });
  };
  return { home, paths, store, library, deps, request, preview, commit, syncs: () => syncs };
}

try {
  const f = fixture();
  const before = readFileSync(f.paths.state, "utf8");
  const p = (await f.preview(bundle())).data.preview;
  check(p.personalPrompts, 1, "旧格式均按个人正文计数");
  check(p.managedBodies, 0, "旧格式无常用设置正文");
  const managedBundle = bundle([personal("ordinary"), { ...personal("head-body"), position: "head" }]);
  managedBundle.version = 4;
  managedBundle.preset.controls = { version: 1, generatorVersion: 1, mode: "generated", enabled: false, options: {}, bindings: { head: { id: "head-body", hash: "a".repeat(64), selected: false } } };
  const managedPreview = planPresetImport(managedBundle, f.deps.readState(), f.library, { choices: { prompts: { "head-body": "skip" } } }).preview;
  check(managedPreview.personalPrompts, 1, "个人正文不包含常用设置正文");
  check(managedPreview.managedBodies, 1, "停用或跳过配套正文仍按文件分类计数");
  check(managedPreview.prompts, 2, "保留旧字段的总数契约");
  check(managedPreview.hasControls, true, "明确包含常用设置");
  check(p.promptRows[0].action, "rename", "个人冲突默认另存");
  check(p.sectionRows[0].action, "reuse", "改写冲突默认复用本地");
  check(p.sectionRows[0].affectedPresets[0].active, true, "会话正在用的预设标记影响");
  check(p.promptRows[0].local.text, "本地正文", "预览带本地正文");
  check(p.promptRows[0].incoming.text, "文件正文", "预览带文件正文");
  check(p.name, "已有预设（导入 2）", "重名另存编号");
  check(readFileSync(f.paths.state, "utf8"), before, "预览不写状态");
  const first = await f.commit(bundle());
  check(first.status, 200, "正常导入成功");
  check(first.data.result.prompts[0].action, "rename", "结果记录另存");
  check(first.data.result.sections[0].action, "reuse", "结果记录复用");
  const final = f.deps.readState();
  check(final.global, JSON.parse(before).global, "不启用全局也不切预设");
  check(final.assignments, JSON.parse(before).assignments, "会话分配不变化");
  check(final.capabilities, JSON.parse(before).capabilities, "其他状态不变化");
  check(final.sectionOverrides["harness:identity"].text, "本地改写", "默认保留本地改写");
  check(final.presets[first.data.id].prompts, ["same-imported"], "另存 id 引用正确");

  for (const action of ["reuse", "skip", "overwrite"]) {
    const x = fixture();
    const result = await x.commit(bundle(), { choices: { prompts: { same: action }, sections: { "harness:identity": action } } });
    check(result.status, 200, `${action} 导入成功`);
    const state = x.deps.readState();
    check(state.presets[result.data.id].prompts, action === "skip" ? [] : ["same"], `${action} 个人引用`);
    check(state.presets[result.data.id].selection.listed, action === "skip" ? [] : ["harness:identity"], `${action} 改写 tag`);
    check(x.library.portable("same").text, action === "overwrite" ? "文件正文" : "本地正文", `${action} 个人正文处理`);
    check(state.sectionOverrides["harness:identity"].text, action === "overwrite" ? "文件改写" : "本地改写", `${action} 改写正文处理`);
  }

  const bad = fixture();
  const invalid = bundle([personal("first"), { ...personal("second"), order: "bad" }]);
  const badResult = await bad.request({ action: "import-commit", markdown: wrap(invalid) });
  check(badResult.status, 400, "第二项非法时整份拒绝");
  check(existsSync(join(bad.paths.prompts, "first.md")), false, "预校验阻止第一项写入");

  const stale = fixture();
  const approved = (await stale.preview(bundle())).data.preview;
  stale.store.save(personal("same", "预览后被修改"));
  const rejected = await stale.commit(bundle(), {}, approved);
  check(rejected.status, 409, "预览后文件变化要求重新确认");
  check(stale.library.portable("same").text, "预览后被修改", "不会覆盖预览后的编辑");
  const changedOptions = fixture();
  const oldPlan = (await changedOptions.preview(bundle())).data.preview;
  check((await changedOptions.commit(bundle(), { choices: { prompts: { same: "overwrite" } } }, oldPlan)).status, 409, "改成覆盖必须重新预览");
  const concurrent = fixture();
  const concurrentPlan = (await concurrent.preview(bundle())).data.preview;
  const both = await Promise.all([concurrent.commit(bundle(), {}, concurrentPlan), concurrent.commit(bundle(), {}, concurrentPlan)]);
  check(both.map((r) => r.status).sort(), [200, 409], "重复提交只导入一次");

  for (const failure of ["second-save", "state-write"]) {
    const x = fixture();
    const data = bundle([personal("same", "覆盖本地"), personal("new-one"), personal("new-two")]);
    const options = { choices: { prompts: { same: "overwrite" }, sections: { "harness:identity": "overwrite" } } };
    const snapshots = [x.paths.catalog, x.paths.state, join(x.paths.prompts, "same.md")].map((path) => [path, readFileSync(path)]);
    const save = x.store.save.bind(x.store);
    let saves = 0;
    x.deps.storeOf = () => ({ ...x.store, save(input) {
      const out = save(input); saves++;
      return failure === "second-save" && saves === 2 ? { ok: false, error: "故障注入：第二项失败" } : out;
    } });
    if (failure === "state-write") x.deps.writeState = () => { writeFileSync(x.paths.state, "半份状态"); throw new Error("故障注入：状态写入失败"); };
    const result = await x.commit(data, options);
    check(result.status, 500, `${failure} 返回失败`);
    check(result.data.rolledBack, true, `${failure} 完整撤销`);
    for (const [path, bytes] of snapshots) check(readFileSync(path), bytes, `${failure} 原文件逐字节恢复`);
    check(existsSync(join(x.paths.prompts, "new-one.md")), false, `${failure} 清掉新建正文`);
    check(existsSync(join(x.paths.prompts, "new-two.md")), false, `${failure} 不留后续正文`);
    check(x.syncs(), 0, `${failure} 不刷新半份数据到运行时`);
  }

  const generated = fixture();
  const originalRead = generated.deps.readState;
  let readCount = 0;
  generated.deps.readState = () => {
    const state = originalRead();
    state.presets.existing.createdAt = `generated-${++readCount}`;
    return state;
  };
  check((await generated.commit(bundle())).status, 200, "首次读取时生成的日期变化不误报导入预览过期");

  const caseIds = fixture();
  const idPlan = planPresetImport(bundle([personal("SAME"), personal("SAME-imported")]), caseIds.deps.readState(), caseIds.library);
  check(idPlan.promptIds, ["SAME-imported-2", "SAME-imported"], "忽略大小写并预留本次其他 id");
  const exact = fixture(); exact.store.save(personal("same", "{{literal}}\n正文\n")); exact.library.reload();
  const exported = await handlePresets({ method: "GET" }, new URL("http://x" + exact.deps.PRESETS_PATH + "?export=1&id=existing"), exact.deps);
  const exportedText = await exported.text();
  check(parsePresetBundle(exportedText).preset.prompts[0].text, "{{literal}}\n正文\n", "导出保存模板转义前原文");

  const corrupt = fixture();
  writeFileSync(corrupt.paths.catalog, "损坏的目录");
  check((await corrupt.preview(bundle())).status, 400, "不覆盖损坏的 catalogue");
  check(readFileSync(corrupt.paths.catalog, "utf8"), "损坏的目录", "坏目录原样保留");
  const corruptState = fixture();
  writeFileSync(corruptState.paths.state, "损坏的状态");
  corruptState.deps.readState = () => ({ presets: {}, sectionOverrides: {}, global: {}, assignments: {} });
  check((await corruptState.preview(bundle())).status, 400, "不以默认状态覆盖损坏文件");
  check(readFileSync(corruptState.paths.state, "utf8"), "损坏的状态", "坏状态原样保留");
  const empty = fixture();
  rmSync(empty.paths.prompts, { recursive: true, force: true });
  const emptyState = empty.deps.readState();
  emptyState.presets = {}; emptyState.sectionOverrides = {};
  writeFileSync(empty.paths.state, JSON.stringify(emptyState));
  check((await empty.commit(bundle([personal("first-ever")]))).status, 200, "没有提示词目录时可以首次导入");
  check(empty.library.portable("first-ever").text, "文件正文", "首次导入创建完整库");
  const shared = fixture();
  const sharedState = shared.deps.readState();
  delete sharedState.sectionOverrides["harness:identity"];
  writeFileSync(shared.paths.state, JSON.stringify(sharedState));
  const sharedPreview = (await shared.preview(bundle())).data.preview;
  check(sharedPreview.requiresAcknowledgement, true, "新增共享改写也检查已有 tag 引用");
  const unacknowledged = await shared.request({ action: "import-commit", markdown: wrap(bundle()), revision: sharedPreview.revision, planToken: sharedPreview.planToken });
  check(unacknowledged.status, 400, "未确认共享影响不能提交");
  check(shared.deps.readState().sectionOverrides, {}, "未确认不保存新增改写");

  const disabled = fixture();
  const disabledPlan = planPresetImport(bundle([{ ...personal("same", ""), mode: "none" }]), disabled.deps.readState(), disabled.library, { choices: { prompts: { same: "overwrite" } } });
  const oldBody = readFileSync(join(disabled.paths.prompts, "same.md"));
  const failedNone = commitPresetImport(disabledPlan, { paths: disabled.paths, store: disabled.store, library: disabled.library, commit: () => { throw new Error("state failure"); } });
  check(failedNone.rolledBack, true, "停用模式写入失败也可恢复");
  check(readFileSync(join(disabled.paths.prompts, "same.md")), oldBody, "停用模式删掉的旧正文也恢复");

  // Simulate an unsuccessful restoration: retain original bytes and a usable manifest.
  const recovery = fixture();
  const recoveryPlan = planPresetImport(bundle(), recovery.deps.readState(), recovery.library, { choices: { prompts: { same: "overwrite" } } });
  const result = commitPresetImport(recoveryPlan, { paths: recovery.paths, store: recovery.store, library: recovery.library,
    commit: () => { throw new Error("故障注入"); }, io: { renameSync: () => { throw new Error("故障注入：恢复失败"); } } });
  check(result.rolledBack, false, "恢复失败不宣称已撤销");
  check(existsSync(join(result.recoveryPath, "manifest.json")), true, "恢复资料可找到");
  check(readdirSync(result.recoveryPath).some((name) => name.endsWith(".bak")), true, "原文件备份保留");
  const recoveryEntries = JSON.parse(readFileSync(join(result.recoveryPath, "manifest.json"), "utf8"));
  for (const entry of recoveryEntries) {
    if (entry.exists) writeFileSync(entry.path, readFileSync(join(result.recoveryPath, entry.backup)));
    else if (existsSync(entry.path)) rmSync(entry.path);
  }
  recovery.library.reload();
  check(recovery.library.portable("same").text, "本地正文", "保留的恢复资料确实能够恢复原正文");
  check(JSON.parse(readFileSync(recovery.paths.state, "utf8")).global, { enabled: false, presetId: "existing" }, "恢复资料可还原状态而非只有文件名");
  console.log(`预设导入可靠性测试：${count} 通过`);
} finally {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
}

import assert from "node:assert/strict";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { applyPatch, revertPatch, hostVersion } from "./lib/host-patch/apply.mjs";
import { applyHostPatch, planHost, revertHostPatch, auditFile } from "./lib/host-patch/engine.mjs";

const home = fs.mkdtempSync(join(tmpdir(), "em-recovery-"));
process.env.DSH_HOME = home;
let checks = 0;
const eq = (a, b, name) => { assert.deepEqual(a, b, name); checks++; };
const patch = { id: 90, name: "recovery-fixture", targets: ["a", "b"].map((pkg) => ({ pkg, rel: ["index.js"], anchors: [{ find: "original", replace: "original // [dsh-em]", expect: 1 }], markers: ["[dsh-em]"] })) };
let ordinal = 0;
function fixture() {
  const dir = join(home, String(++ordinal));
  const pluginsRoot = join(dir, "dsh", "node_modules", "@deepseek-ai");
  const backupRoot = join(dir, "backups");
  for (const t of patch.targets) { fs.mkdirSync(join(pluginsRoot, t.pkg), { recursive: true }); fs.writeFileSync(join(pluginsRoot, t.pkg, "index.js"), "original"); }
  const versionFile = join(dir, "dsh", "package.json");
  fs.writeFileSync(versionFile, JSON.stringify({ name: "@deepseek-ai/dsh", version: "0.2.0-rc.2" }));
  const options = { pluginsRoot, backupRoot };
  return { options, versionFile, file: (pkg) => join(pluginsRoot, pkg, "index.js"), apply: (io) => applyPatch(patch, { ...options, io }), revert: (backup, io) => revertPatch(patch, { ...options, backup, io }) };
}
try {
  const good = fixture(), applied = good.apply();
  eq(applied.outcome, "applied", "正常应用");
  const manifest = JSON.parse(fs.readFileSync(join(applied.backup, "manifest.json"), "utf8"));
  eq(manifest.targets.every((t) => /^[a-f0-9]{64}$/.test(t.beforeHash) && /^[a-f0-9]{64}$/.test(t.afterHash)), true, "完整字节哈希");
  eq(good.revert(applied.backup).outcome, "reverted", "正常回滚");
  eq(good.revert(applied.backup).outcome, "already-reverted", "重复回滚不写");

  for (const failure of ["version", "third-party", "backup", "missing", "legacy", "patch", "root"]) {
    const f = fixture(), a = f.apply();
    let backup = a.backup;
    if (failure === "version") fs.writeFileSync(f.versionFile, JSON.stringify({ name: "@deepseek-ai/dsh", version: "0.2.1-alpha.1" }));
    if (failure === "third-party") fs.appendFileSync(f.file("b"), " // other plugin");
    if (failure === "backup") fs.appendFileSync(join(backup, "b", "index.js"), "corrupted");
    if (failure === "missing") fs.unlinkSync(join(backup, "b", "index.js"));
    if (failure === "legacy") fs.unlinkSync(join(backup, "manifest.json"));
    if (failure === "patch" || failure === "root") {
      const file = join(backup, "manifest.json"), m = JSON.parse(fs.readFileSync(file));
      if (failure === "patch") m.patchId = 1; else m.hostRoot = home;
      fs.writeFileSync(file, JSON.stringify(m));
    }
    const before = ["a", "b"].map((pkg) => fs.readFileSync(f.file(pkg)));
    const result = f.revert(backup);
    eq(result.outcome, "refused", failure + " 拒绝旧备份覆盖");
    eq(result.restored, [], failure + " 全部预检失败不还原第一项");
    eq(["a", "b"].map((pkg) => fs.readFileSync(f.file(pkg))), before, failure + " 当前宿主逐字节保留");
  }

  const unknown = fixture(); fs.writeFileSync(unknown.versionFile, '{"name":"unrelated","version":"1"}');
  eq(hostVersion(unknown.options.pluginsRoot), null, "不冒认无关包版本");
  eq(unknown.apply().outcome, "refused", "无宿主版本不创建补丁");
  eq(fs.readFileSync(unknown.file("a"), "utf8"), "original");
  const mixed = fixture(); fs.writeFileSync(mixed.file("b"), "upgraded source");
  eq(mixed.apply().outcome, "refused", "一项漂移时不写另一项 pending 文件");
  eq(fs.readFileSync(mixed.file("a"), "utf8"), "original");

  const partial = fixture();
  const failSecond = { renameSync: (from, to) => { if (to === partial.file("b")) throw new Error("injected second write failure"); fs.renameSync(from, to); } };
  const halfway = partial.apply(failSecond);
  eq(halfway.outcome, "partial", "第二项失败明确报告部分完成");
  eq(halfway.changed, true, "失败仍报告已有磁盘变化");
  eq(halfway.applied, false, "不把部分成功当全部成功");
  const recovered = partial.revert(halfway.backup);
  eq(recovered.outcome, "reverted", "部分应用可从同一备份恢复");
  eq(recovered.unchanged, ["b/index.js"], "未写入目标不重复恢复");
  eq(["a", "b"].map((pkg) => fs.readFileSync(partial.file(pkg), "utf8")), ["original", "original"]);

  const interrupted = fixture(), full = interrupted.apply();
  const interruptedRestore = interrupted.revert(full.backup, { renameSync: (from, to) => { if (to === interrupted.file("b")) throw new Error("injected revert failure"); fs.renameSync(from, to); } });
  eq(interruptedRestore.outcome, "partial"); eq(interruptedRestore.changed, true);
  eq(interruptedRestore.restored, ["a/index.js"]); eq(interruptedRestore.failed.length, 1);
  eq(interrupted.revert(full.backup).outcome, "reverted", "回滚失败后可重试剩余目标");

  // A changed symlink target must never redirect restoration outside the host root.
  const linked = fixture(), linkApply = linked.apply();
  const outside = join(home, "external"); fs.mkdirSync(outside); fs.writeFileSync(join(outside, "index.js"), "external untouched");
  fs.rmSync(join(linked.options.pluginsRoot, "b"), { recursive: true });
  fs.symlinkSync(outside, join(linked.options.pluginsRoot, "b"), process.platform === "win32" ? "junction" : "dir");
  eq(linked.revert(linkApply.backup).outcome, "refused", "路径跳转拒绝回滚");
  eq(fs.readFileSync(join(outside, "index.js"), "utf8"), "external untouched");

  const runtime = fixture(), sandbox = join(runtime.options.pluginsRoot, "dsh-sandbox", "lib", "index.js");
  fs.mkdirSync(join(runtime.options.pluginsRoot, "dsh-sandbox", "lib"), { recursive: true });
  const clean = "async function approveEscalation(request) {\n\tconst { requestedMode: mode, effectiveMode, justification, subject } = request;\n\tif (mode === effectiveMode) return effectiveMode;\n}\n";
  fs.writeFileSync(sandbox, clean);
  const runtimeApply = applyHostPatch(runtime.options.pluginsRoot, 1);
  eq(runtimeApply.restartRequired, true);
  eq(planHost(runtime.options.pluginsRoot).runtimeState, "restart-required", "同一进程未把写盘等同生效");
  const moduleURL = new URL("./lib/host-patch/engine.mjs", import.meta.url).href;
  const restarted = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `import {planHost} from ${JSON.stringify(moduleURL)}; console.log(JSON.stringify(planHost(${JSON.stringify(runtime.options.pluginsRoot)})));`], { encoding: "utf8" }));
  eq(restarted.runtimeState, "restart-observed", "另一个真实进程确认重启");
  eq(restarted.restartRequired, false); eq(restarted.patches[0].status, "applied", "重启后重新检查磁盘");
  eq(revertHostPatch(runtime.options.pluginsRoot, 1, runtimeApply.backup).outcome, "reverted");
  eq(planHost(runtime.options.pluginsRoot).lastOperation.outcome, "reverted");
  eq(planHost(runtime.options.pluginsRoot).restartRequired, true, "回滚也要求重启");
  const killed = applyHostPatch(runtime.options.pluginsRoot, 1);
  const killedManifest = join(killed.backup, "manifest.json");
  const savedManifest = JSON.parse(fs.readFileSync(killedManifest, "utf8"));
  savedManifest.status = "prepared"; savedManifest.bootId = "previous-process";
  fs.writeFileSync(killedManifest, JSON.stringify(savedManifest)); fs.writeFileSync(auditFile(), "");
  const afterCrash = planHost(runtime.options.pluginsRoot);
  eq(afterCrash.lastOperation.outcome, "partial", "进程在审计前退出仍能发现未完成操作");
  eq(afterCrash.runtimeState, "restart-observed", "准备记录保留之前的进程身份");
  eq(revertHostPatch(runtime.options.pluginsRoot, 1, killed.backup).outcome, "reverted", "中断的应用也能凭预写入记录恢复");
  console.log(`宿主恢复保障测试：${checks} 通过`);
} finally { fs.rmSync(home, { recursive: true, force: true }); }

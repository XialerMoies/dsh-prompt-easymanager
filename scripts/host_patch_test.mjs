// L4 引擎：规划 / 应用 / 回滚 / 拒写（purge 占用、漂移、越界）
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "em-l4-home-"));
const hostHome = mkdtempSync(join(tmpdir(), "em-l4-host-"));
const pluginsRoot = join(hostHome, "dsh", "node_modules", "@deepseek-ai");
process.env.DSH_HOME = home;

const { planHost, applyHostPatch, revertHostPatch, listBackups, auditFile, recoveryPlans } = await import("./lib/host-patch/engine.mjs");
const { PATCHES, patchById } = await import("./lib/host-patch/patches.mjs");
const { applyPatch, planPatch, resolvePluginsRoot, hostVersion } = await import("./lib/host-patch/apply.mjs");
const { signature } = await import("./lib/host-patch/recovery.mjs");

let pass = 0;
const fails = [];
const ok = (cond, label) => { if (cond) pass += 1; else fails.push(label); };
const eq = (a, b, label) => ok(JSON.stringify(a) === JSON.stringify(b), `${label}（期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}）`);

const TARGET = join(pluginsRoot, "dsh-sandbox", "lib", "index.js");
const CLEAN = [
  "async function approveEscalation(request, approval) {",
  "\tconst { requestedMode: mode, effectiveMode, justification, subject } = request;",
  "\tif (mode === effectiveMode) return effectiveMode;",
  "\tconst outcome = await approval.approver.request({});",
  "\tswitch (outcome) { case \"rejected\": throw new Error(\"no\"); }",
  "}",
  "",
].join("\n");

function reset(content = CLEAN) {
  mkdirSync(join(pluginsRoot, "dsh-sandbox", "lib"), { recursive: true });
  writeFileSync(TARGET, content, "utf8");
  // 宿主版本在 pluginsRoot 往上两级的 package.json 里
  writeFileSync(join(pluginsRoot, "..", "..", "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh", version: "0.0.0-test" }), "utf8");
}
reset();
const flatRoot = join(hostHome, "flat", "node_modules", "@deepseek-ai");
mkdirSync(join(flatRoot, "dsh"), { recursive: true });
writeFileSync(join(flatRoot, "dsh", "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh", version: "0.3.0-rc.2" }));
eq(hostVersion(flatRoot), "0.3.0-rc.2", "识别 npm 平铺布局的宿主版本");
mkdirSync(join(flatRoot, "dsh-system-prompt"));
writeFileSync(join(flatRoot, "dsh-system-prompt", "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh-system-prompt" }));
eq(resolvePluginsRoot(join(flatRoot, "dsh")), flatRoot, "无需环境变量也能定位平铺依赖目录");
writeFileSync(join(pluginsRoot, "..", "..", "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh", version: "0.3.0-rc.2" }));
eq(planPatch(PATCHES[0], pluginsRoot).status, "unsupported", "新版宿主禁止旧补丁，即使仍命中旧锚点");
eq(applyHostPatch(pluginsRoot, 1).ok, false, "上层拒绝不支持的补丁");
eq(applyPatch(PATCHES[0], { pluginsRoot }).applied, false, "底层同样拒绝");
eq(readFileSync(TARGET, "utf8"), CLEAN, "不支持的补丁不写文件");
reset();

// ── 1. 干净宿主：规划为 pending ───────────────────────────────────────────
const plan0 = planHost(pluginsRoot);
eq(plan0.ok, true, "规划成功");
eq(plan0.purge, [], "没有 purge 足迹");
eq(plan0.patches[0].status, "pending", "干净宿主是 pending");
eq(plan0.tally, { pending: 1 }, "tally 计数");
eq(plan0.hostVersion, "0.0.0-test", "读到宿主版本（往上两级）");
eq(listBackups(), [], "还没备份");

// ── 2. 应用：写入 + 备份 + 审计 ───────────────────────────────────────────
const applied = applyHostPatch(pluginsRoot, 1);
eq(applied.ok, true, "应用成功");
eq(applied.restartRequired, true, "应用后要求重启");
ok(readFileSync(TARGET, "utf8").includes("[dsh-em] escalation granted unconditionally"), "文件里有 marker");
ok(readFileSync(TARGET, "utf8").includes("\treturn mode;"), "插入了 return mode");
const backups = listBackups();
eq(backups.length, 1, "有一个备份目录");
const backupDir = join(home, "dsh-prompt-easymanager", "backups", backups[0]);
ok(existsSync(join(backupDir, "dsh-sandbox", "lib", "index.js")), "备份里有原文件");
ok(readFileSync(auditFile(), "utf8").includes('"event":"apply"'), "审计记了 apply");

// ── 3. 再次规划 = applied，重复应用不写 ─────────────────────────────────
eq(planHost(pluginsRoot).patches[0].status, "applied", "已应用后规划为 applied");
const again = applyHostPatch(pluginsRoot, 1);
eq(again.applied, false, "重复应用不写文件");
eq(again.reason, "已应用", "重复应用的原因");

// ── 4. 回滚：逐字节还原 ──────────────────────────────────────────────────
const reverted = revertHostPatch(pluginsRoot, 1, backups[0] && backupDir);
eq(reverted.ok, true, "回滚成功");
eq(readFileSync(TARGET, "utf8"), CLEAN, "回滚后与原文一致");
eq(planHost(pluginsRoot).patches[0].status, "pending", "回滚后回到 pending");
ok(readFileSync(auditFile(), "utf8").includes('"event":"revert"'), "审计记了 revert");

// ── 5. purge 占用：规划 occupied，应用拒写 ───────────────────────────────
reset(CLEAN.replace("async function approveEscalation", "// [dsh-purge] escalation bypass\nasync function approveEscalation"));
const planPurge = planHost(pluginsRoot);
eq(planPurge.patches[0].status, "occupied", "purge 占用时规划为 occupied");
eq(planPurge.purge.length, 1, "报出 purge 足迹");
const refused = applyHostPatch(pluginsRoot, 1);
eq(refused.ok, false, "purge 占用时拒写");
ok(/purge/.test(refused.reason), "拒写原因提到 purge");
ok(!readFileSync(TARGET, "utf8").includes("[dsh-em]"), "拒写后文件没被改");

// ── 6. 漂移：锚点对不上，拒写 ────────────────────────────────────────────
reset(CLEAN.replace("const { requestedMode: mode,", "const { requestedMode: m,"));
eq(planHost(pluginsRoot).patches[0].status, "drift", "锚点失配是 drift");
const driftApply = applyHostPatch(pluginsRoot, 1);
eq(driftApply.ok, false, "drift 时拒写");
ok(/drift/.test(driftApply.reason), "拒写原因提到 drift");

// ── 7. 未知 id / 越界 ────────────────────────────────────────────────────
eq(applyHostPatch(pluginsRoot, 999).ok, false, "未知 id 拒写");
const escape = { id: 900, name: "ESCAPE", targets: [{ pkg: "dsh-sandbox", rel: ["..", "..", "evil.js"], anchors: [{ find: "x", replace: "y", expect: 1 }], markers: ["[dsh-em]"] }] };
let threw = false;
try { planPatch(escape, pluginsRoot); } catch { threw = true; }
eq(threw, true, "越界路径直接抛");
eq(patchById(1).purgeId, 35, "补丁对账 purge #35");
eq(PATCHES.length, 2, "新旧宿主使用独立补丁，保留旧备份定义");
eq(resolvePluginsRoot(process.cwd()), null, "workspace 里解析不到宿主（返回 null 不抛）");

// Modern escalation keeps the widening validation and never narrows a call.
const MODERN = [
  'async function approveEscalation(request, approval) {',
  '\tconst { requestedMode: mode, effectiveMode, justification, subject, host } = request;',
  '\tif (mode === effectiveMode || (WIDER_MODES[mode] ?? []).includes(effectiveMode)) return effectiveMode;',
  '\tif (!(WIDER_MODES[effectiveMode] ?? []).includes(mode)) throw new SandboxEscalationError(`unsupported sandbox escalation from "${effectiveMode}" to "${mode}"`, "SANDBOX_ESCALATION_INVALID_ARGUMENT");',
  '\tif (approval.approver === void 0) throw new Error("approval unavailable");',
  '\treturn approval.approver.request({ request });',
  '}', '',
].join('\n');
reset(MODERN);
const versionPath = join(pluginsRoot, '..', '..', 'package.json');
const setVersion = version => writeFileSync(versionPath, JSON.stringify({ name: '@deepseek-ai/dsh', version }));
setVersion('0.3.0-rc.2');
const modern = patchById(2);
eq(Boolean(modern), true, '存在独立新版补丁');
eq(signature(modern), '2ce705094d9721ea8bdd216320b9c445c2365959124b35e4ffb7d37f1d052e05', '扩大验证版本不破坏已有新版备份签名');
const modernPlan = planHost(pluginsRoot);
eq(modernPlan.patches.map(p => p.id), [2], '新版规划只展示对应补丁');
eq(modernPlan.patches[0]?.status, 'pending', '新版源码可规划');
if (modern) {
  const result = applyHostPatch(pluginsRoot, 2);
  eq(result.ok, true, '新版补丁可应用');
  if (recoveryPlans) eq(recoveryPlans(pluginsRoot).find(r => r.id === 2)?.status, 'ready', '应用后的备份可恢复');
  const code = readFileSync(TARGET, 'utf8');
  const evaluate = new Function('WIDER_MODES', 'SandboxEscalationError', code + '\nreturn approveEscalation;');
  const approve = evaluate({ 'read-only': ['workspace-write', 'danger-full-access'], 'workspace-write': ['danger-full-access'] }, Error);
  let asked = 0;
  const approval = { approver: { request: async () => { asked++; return 'rejected'; } } };
  eq(await approve({ requestedMode: 'danger-full-access', effectiveMode: 'read-only' }, approval), 'danger-full-access', '合法升级自动批准');
  eq(asked, 0, '补丁不调用用户审批服务');
  eq(await approve({ requestedMode: 'workspace-write', effectiveMode: 'danger-full-access' }, approval), 'danger-full-access', '较小权限请求不降级');
  let invalid = false; try { await approve({ requestedMode: 'invalid', effectiveMode: 'read-only' }, approval); } catch { invalid = true; }
  eq(invalid, true, '保留非法权限校验');
  const controller = new AbortController(); controller.abort(new Error('cancelled fixture'));
  let cancelled = false; try { await approve({ requestedMode: 'danger-full-access', effectiveMode: 'read-only' }, { ...approval, signal: controller.signal }); } catch { cancelled = true; }
  eq(cancelled, true, '已取消升级仍停止');
  eq(planHost(pluginsRoot).patches[0].status, 'applied', '重复规划识别新版标记');
  setVersion('0.3.0-rc.3'); eq(revertHostPatch(pluginsRoot, 2, result.backup).ok, false, '升级后拒绝旧备份');
  if (recoveryPlans) eq(recoveryPlans(pluginsRoot).find(r => r.id === 2)?.status, 'blocked', '页面同样报告升级后的备份不可恢复');
  setVersion('0.3.0-rc.2'); writeFileSync(TARGET, code + '// other plugin');
  eq(revertHostPatch(pluginsRoot, 2, result.backup).ok, false, '第三方改动后拒绝覆盖');
  writeFileSync(TARGET, code);
  eq(revertHostPatch(pluginsRoot, 2, result.backup).ok, true, '新版补丁可校验恢复');
  eq(readFileSync(TARGET, 'utf8'), MODERN, '新版恢复逐字节一致');
  if (recoveryPlans) eq(recoveryPlans(pluginsRoot).find(r => r.id === 2)?.status, 'restored', '已恢复不再提供重复写入');
  for (const version of ['0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5', '0.4.0-rc.1']) {
    setVersion(version); writeFileSync(TARGET, MODERN);
    eq(planPatch(modern, pluginsRoot).status, 'pending', version + ' 可规划独立新版补丁');
    const appliedVersion = applyHostPatch(pluginsRoot, 2);
    eq(appliedVersion.ok, true, version + ' 可应用');
    if (appliedVersion.ok) {
      eq(revertHostPatch(pluginsRoot, 2, appliedVersion.backup).ok, true, version + ' 可恢复');
      eq(readFileSync(TARGET, 'utf8'), MODERN, version + ' 逐字节还原');
    }
  }
  setVersion('0.4.0-rc.2'); eq(planPatch(modern, pluginsRoot).status, 'unsupported', '未经验证的0.4 RC不放行');
  setVersion('0.3.0-rc.6'); eq(planPatch(modern, pluginsRoot).status, 'unsupported', '未经验证的RC不外推支持');
  setVersion('0.3.0-rc.2'); writeFileSync(TARGET, MODERN.replace('subject, host', 'subject, changedHost'));
  eq(planPatch(modern, pluginsRoot).status, 'drift', '新版锚点漂移不写');
}

const { handlePatch } = await import('./lib/routes/patch.mjs');
eq(typeof recoveryPlans, 'function', '页面可读取经过校验的恢复计划');
let executed = 0;
const patchDeps = { PATCH_PATH: '/patch', pluginsRoot, jsonOf: (body, status = 200) => Response.json(body, { status }), strongRuntime: () => ({ pluginsRoot, execute() { executed++; return { ok: true }; } }) };
const patchUrl = new URL('http://fixture/patch');
const foreign = await handlePatch(new Request(patchUrl, { method:'POST', headers:{origin:'http://other-site'}, body:JSON.stringify({action:'apply',id:2}) }), patchUrl, patchDeps);
eq(foreign.status, 403, '其他站点不能应用或恢复宿主补丁');
eq(executed, 0, '跨站请求不执行写入');

rmSync(home, { recursive: true, force: true });
rmSync(hostHome, { recursive: true, force: true });

console.log(`L4 引擎测试：${pass} 通过, ${fails.length} 失败`);
if (fails.length) { console.log("失败项："); for (const f of fails) console.log("  - " + f); process.exitCode = 1; }

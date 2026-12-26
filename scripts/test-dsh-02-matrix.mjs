// Each exact official host gets one complete dependency tree and two isolated test processes.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { DSH_RC_VERSIONS } from "./lib/release-versions.mjs";
import { sourceIdentity } from "./lib/runtime-identity.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const targets = DSH_RC_VERSIONS.filter(version => /^0\.2\.[012]-rc\.\d+$/.test(version));
const selected = process.argv.slice(3);
if (selected.some(version => !targets.includes(version)) || new Set(selected).size !== selected.length) {
  throw new Error("仅允许选择不重复的 0.2.0、0.2.1、0.2.2 精确 RC 版本");
}
const versions = selected.length ? selected : targets;
const output = process.argv[2] ? resolve(process.argv[2]) : null;
const logRoot = output ? output + ".logs" : null;
if (logRoot) mkdirSync(logRoot, { recursive: true });
const npm = [process.env.npm_execpath, join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js")].find(p => p && existsSync(p));
if (!npm) throw new Error("请通过 npm run test:dsh:02 运行以定位 npm");
const candidateRoot = resolve(process.env.DSH_TEST_PLUGIN_ROOT || root);
const candidate = sourceIdentity(candidateRoot);
const harnessIdentity = () => {
  const hash = createHash("sha256");
  for (const name of ["test-dsh-02-matrix.mjs", "dsh_runtime_test.mjs", "dsh_runtime_core.mjs", "dsh_runtime_legacy.mjs", "dsh_runtime_modern.mjs", "lib/runtime-report.mjs"]) {
    hash.update(name + "\0").update(readFileSync(join(root, "scripts", name))).update("\0");
  }
  return hash.digest("hex");
};
const harnessFingerprint = harnessIdentity();
const run = promisify(execFile);
const rows = [];
const env = { ...process.env, npm_config_prefer_offline: "true", DSH_TEST_PLUGIN_ROOT: candidateRoot, DSH_TEST_STRICT_CLEAN: "1" };
let cursor = 0;
await Promise.all(Array.from({ length: 2 }, async () => {
  while (cursor < versions.length) {
    const version = versions[cursor++];
    const work = mkdtempSync(join(tmpdir(), "em-02-host-"));
    const row = { version, stages: {}, status: "failed" };
    const log = (stage, value) => { if (logRoot) writeFileSync(join(logRoot, version + "." + stage + ".log"), value); };
    console.log("验证核心与完整套件：" + version);
    try {
      const install = await run(process.execPath, [npm, "install", "--prefix", work, "--ignore-scripts", "--no-audit", "--no-fund", "--registry", "https://registry.npmjs.org", "@deepseek-ai/dsh@" + version], { env, timeout: 600000, maxBuffer: 8 * 1024 * 1024 });
      log("install", install.stdout + install.stderr);
      const host = join(work, "node_modules/@deepseek-ai/dsh");
      const hostPackage = JSON.parse(readFileSync(join(host, "package.json"), "utf8"));
      if (hostPackage.name !== "@deepseek-ai/dsh" || hostPackage.version !== version) throw new Error("安装版本不符");
      const lock = JSON.parse(readFileSync(join(work, "package-lock.json"), "utf8"));
      row.officialPackage = { version, integrity: lock.packages["node_modules/@deepseek-ai/dsh"]?.integrity ?? null, engines: hostPackage.engines };
      for (const scope of ["core", "full"]) {
        const reportPath = join(work, scope + ".json");
        try {
          const result = await run(process.execPath, [join(root, "scripts/dsh_runtime_test.mjs"), host], { env: { ...env, DSH_TEST_SCOPE: scope, DSH_TEST_REPORT: reportPath }, timeout: 150000, maxBuffer: 8 * 1024 * 1024 });
          log(scope, result.stdout + result.stderr);
          const report = JSON.parse(readFileSync(reportPath, "utf8"));
          if (report.hostVersion !== version || report.pluginRoot !== candidateRoot || !report.completed || !report.fullyVerified || report.failed || report.skipped || !report.passed) throw new Error("执行范围、候选路径或零跳过/失败要求不满足");
          const required = scope === "core" ? ["core:routes-independent-rewrite-and-import", "core:session-scope-framing-and-next-turn", "core:delete-body-clears-reference-preserves-combination", "core:complete-mode-and-unsupported-settings"]
            : ["guard:cross-session-and-turn", "capabilities:actual-context-tool-text-and-settings", "approval:policy-exemption-and-audit", "evidence:request-reply-and-existing-session-update", "strong:checks-patch-new-process-and-recovery", "management:native-profile-persistence-and-loader-reconciliation"];
          if (required.some(name => !report.cases.some(item => item.name === name && item.status === "passed"))) throw new Error("未执行要求的核心、增强、证据或补丁用例");
          row.stages[scope] = { status: "passed", ...report };
          console.log(`${version} ${scope}: ${report.passed} 项 / ${report.assertions} 条断言通过`);
        } catch (error) {
          let report;
          try { report = JSON.parse(readFileSync(reportPath, "utf8")); } catch {}
          log(scope, [error.stdout, error.stderr, error.stack].filter(Boolean).join("\n"));
          row.stages[scope] = { status: "failed", reason: String(error.message), report };
          console.error(`${version} ${scope}: FAIL（详见逐版报告与日志）`);
        }
      }
      row.status = Object.values(row.stages).length === 2 && Object.values(row.stages).every(stage => stage.status === "passed") ? "passed" : "failed";
    } catch (error) {
      row.reason = String(error.message);
      log("failure", [error.stdout, error.stderr, error.stack].filter(Boolean).join("\n"));
      console.error(version + ": 安装或验证准备失败");
    } finally {
      // mkdtemp supplies this exact disposable directory; never remove a configured installation.
      rmSync(work, { recursive: true, force: true });
    }
    rows.push(row);
  }
}));
rows.sort((a, b) => versions.indexOf(a.version) - versions.indexOf(b.version));
const unchanged = sourceIdentity(candidateRoot).fingerprint === candidate.fingerprint && harnessIdentity() === harnessFingerprint;
const passed = unchanged && rows.length === versions.length && rows.every(row => row.status === "passed");
const result = { generatedAt: new Date().toISOString(), node: process.version,
  scope: "Current source, official complete dependencies; separate core and full service runs. Disposable state and patch targets; no Web server or paid model.",
  versions, completeMatrix: versions.length === targets.length, candidate, harnessFingerprint, unchanged, passed, rows };
if (output) { mkdirSync(dirname(output), { recursive: true }); writeFileSync(output, JSON.stringify(result, null, 2) + "\n"); }
console.log(`0.2.x RC：${rows.filter(row => row.status === "passed").length}/${versions.length} 通过${versions.length === targets.length ? "" : "（指定版本，非完整矩阵）"}`);
if (!passed) process.exitCode = 1;

// Full official dependency trees, isolated state and fixed responses; no Web server or paid model.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { DSH_RC_VERSIONS } from "./lib/release-versions.mjs";
import { sourceIdentity } from "./lib/runtime-identity.mjs";

const targets = DSH_RC_VERSIONS.filter(version => /^0\.3\.0-rc\.[1-5]$/.test(version));
const selected = process.argv.slice(3);
if (selected.some(version => !targets.includes(version)) || new Set(selected).size !== selected.length) {
  throw new Error("仅允许选择不重复的 0.3.0-rc.1～rc.5");
}
const versions = selected.length ? selected : targets;
const cleanScript = fileURLToPath(new URL("test-dsh-clean.mjs", import.meta.url));
const candidateRoot = resolve(process.env.DSH_TEST_PLUGIN_ROOT || fileURLToPath(new URL("..", import.meta.url)));
const candidate = sourceIdentity(candidateRoot);
const output = process.argv[2] ? resolve(process.argv[2]) : null;
const work = mkdtempSync(join(tmpdir(), "em-03-matrix-"));
const run = promisify(execFile);
const rows = [];
let cursor = 0;
try {
  await Promise.all(Array.from({ length: 2 }, async () => {
    while (cursor < versions.length) {
      const version = versions[cursor++];
      const reportPath = join(work, version + ".json");
      console.log("验证完整套件：" + version);
      try {
        await run(process.execPath, [cleanScript, version], {
          env: { ...process.env, npm_config_prefer_offline: "true", DSH_TEST_SCOPE: "full", DSH_TEST_REPORT: reportPath },
          timeout: 900000, maxBuffer: 8 * 1024 * 1024,
        });
        const report = JSON.parse(readFileSync(reportPath, "utf8"));
        if (report.hostVersion !== version || !report.completed || !report.fullyVerified || report.failed || report.skipped
          || !report.cases.some(item => item.name === "modern:sandbox-patch-apply-restart-recover" && item.status === "passed")) {
          throw new Error("版本、完整执行、零跳过或沙箱补丁验收不满足要求");
        }
        rows.push({ version, status: "passed", scope: "full", ...report });
        console.log(`${version}: ${report.passed} 项 / ${report.assertions} 条断言通过`);
      } catch (error) {
        let report;
        try { report = JSON.parse(readFileSync(reportPath, "utf8")); } catch {}
        rows.push({ version, status: "failed", scope: "full", report,
          reason: String(error.message), output: [error.stdout, error.stderr].filter(Boolean).join("\n") });
        console.error(version + ": FAIL " + error.message);
      }
    }
  }));
  rows.sort((a, b) => versions.indexOf(a.version) - versions.indexOf(b.version));
  const unchanged = sourceIdentity(candidateRoot).fingerprint === candidate.fingerprint;
  const passed = unchanged && rows.length === versions.length && rows.every(row => row.status === "passed");
  const result = { generatedAt: new Date().toISOString(), node: process.version,
    scope: "Exact official DSH packages with complete dependencies; full service suite, sandbox patch apply/new-process/recovery; no per-version browser or live-model test.",
    versions, completeMatrix: versions.length === targets.length, candidate, unchanged, passed, rows };
  if (output) { mkdirSync(dirname(output), { recursive: true }); writeFileSync(output, JSON.stringify(result, null, 2) + "\n"); }
  console.log(`0.3.0 RC：${rows.filter(row => row.status === "passed").length}/${versions.length} 通过${versions.length === targets.length ? '' : '（指定版本，非完整矩阵）'}`);
  if (!passed) process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}

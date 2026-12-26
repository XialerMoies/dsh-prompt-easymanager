// Install an exact official host and all its dependencies; never borrow a patched installation.
import { existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
const exactVersion = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/;
const directVersion = exactVersion.test(process.argv[2] || "") ? process.argv[2] : null;
let version = directVersion;
if (!version) {
  const installed = resolve(process.argv[2] || process.env.DSH_TEST_HOST || "D:/Node/node_global/node_modules/@deepseek-ai/dsh");
  const pkg = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  if (pkg.name !== "@deepseek-ai/dsh") throw new Error("请传入 DSH 安装目录或精确版本");
  version = process.argv[3] || pkg.version;
}
if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) throw new Error("验证版本必须是精确 DSH 版本号");
const npm = [process.env.npm_execpath, join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js")].find(p => p && existsSync(p));
if (!npm) throw new Error("请通过 npm run test:dsh:clean 运行，以定位 npm");
// Explicit test-only snapshot for an upstream metadata/tarball publication gap.
// This never writes the user's host, Profile or EM package dependencies.
const snapshot = process.env.DSH_TEST_DEPENDENCY_SNAPSHOT;
if (snapshot && snapshot !== "eventsource-parser-3.1.1") throw new Error("未知的测试依赖快照");
const home = mkdtempSync(join(tmpdir(), "em-clean-dsh-"));
try {
  if (snapshot) {
    writeFileSync(join(home, "package.json"), JSON.stringify({ private: true, overrides: { "eventsource-parser": "3.1.1" } }));
    console.log("测试依赖快照：eventsource-parser 3.1.1（3.1.2 官方 tarball 返回 404）");
  }
  console.log(`安装官方 DSH ${version} 及其完整依赖到临时目录；不改真实安装或 Profile。`);
  execFileSync(process.execPath, [npm, "install", "--prefix", home, "--ignore-scripts", "--no-audit", "--no-fund", "--registry", "https://registry.npmjs.org", "@deepseek-ai/dsh@" + version], { stdio: "inherit", timeout: 600000 });
  const clean = join(home, "node_modules/@deepseek-ai/dsh");
  if (JSON.parse(readFileSync(join(clean, "package.json"), "utf8")).version !== version) throw new Error("下载宿主版本不一致");
  let dependencySnapshot = null;
  if (snapshot) {
    const lock = JSON.parse(readFileSync(join(home, "package-lock.json"), "utf8"));
    const semver = createRequire(npm)("semver");
    const consumers = Object.entries(lock.packages).filter(([, p]) => p.dependencies?.["eventsource-parser"])
      .map(([path, p]) => ({ path, range: p.dependencies["eventsource-parser"] }));
    if (!consumers.length || consumers.some(p => !semver.satisfies("3.1.1", p.range))) throw new Error("快照不满足宿主依赖范围");
    const installed = lock.packages["node_modules/eventsource-parser"];
    if (installed?.version !== "3.1.1") throw new Error("实际依赖不符合测试快照");
    dependencySnapshot = { package: "eventsource-parser", version: installed.version, integrity: installed.integrity,
      reason: "Official 3.1.2 tarball returned HTTP 404; explicit test-only snapshot, within every declared dependency range", consumers };
  }
  execFileSync(process.execPath, [fileURLToPath(new URL("dsh_runtime_test.mjs", import.meta.url)), clean], {
    stdio: "inherit", timeout: 120000, env: { ...process.env, DSH_TEST_STRICT_CLEAN: "1" },
  });
  if (dependencySnapshot && process.env.DSH_TEST_REPORT) {
    const report = JSON.parse(readFileSync(process.env.DSH_TEST_REPORT, "utf8"));
    writeFileSync(process.env.DSH_TEST_REPORT, JSON.stringify({ ...report, dependencySnapshot }, null, 2));
  }
} finally {
  if (resolve(home).startsWith(resolve(tmpdir()) + sep)) rmSync(home, { recursive: true, force: true });
}

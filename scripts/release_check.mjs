// Verify the artifact that would be published, rather than only the working tree.
// Release acceptance installs each pinned official host with its own complete dependency tree.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { releaseVersions } from "./lib/release-versions.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PKG = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const NPM = process.platform === "win32" ? "npm.cmd" : "npm";
const NODE = process.execPath;
// Explicit release baseline; never infer validation coverage from the developer's installed version.
const DSH_VERSIONS = releaseVersions(process.env.DSH_RELEASE_VERSION);
let packedFiles = [];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: "utf8",
    shell: process.platform === "win32" && command === NPM,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const output = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
    throw new Error(`${command} ${args.join(" ")} failed (${result.status})${output ? `\n${output}` : ""}`);
  }
  return result;
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function clientFiles(root) {
  return readdirSync(root)
    .filter((name) => /^client(?:\.[A-Za-z0-9][A-Za-z0-9._-]*)?\.js$/.test(name))
    .sort();
}

function assertClientRevision(root, label) {
  const host = join(root, "client.js");
  if (!existsSync(host)) throw new Error(`${label} 缺少 client.js`);
  const hostMtime = statSync(host).mtimeMs;
  const stale = clientFiles(root)
    .filter((name) => name !== "client.js")
    .filter((name) => statSync(join(root, name)).mtimeMs > hostMtime + 2000);
  if (stale.length > 0) {
    throw new Error(`${label} 的 chunk 比 client.js 更新，版本指纹可能不会变化：${stale.join(", ")}`);
  }
}

function assertInstalledPackage(packageDir, label) {
  const installedPackagePath = join(packageDir, "package.json");
  if (!existsSync(installedPackagePath)) throw new Error(`${label} 缺少 package.json`);
  const installed = JSON.parse(readFileSync(installedPackagePath, "utf8"));
  if (installed.name !== PKG.name || installed.version !== PKG.version) {
    throw new Error(`${label} 版本不一致：${installed.name}@${installed.version}，期望 ${PKG.name}@${PKG.version}`);
  }
  for (const name of packedFiles) {
    const source = join(ROOT, name);
    const target = join(packageDir, name);
    if (!existsSync(target)) throw new Error(`${label} 缺少 ${name}`);
    if (sha256(source) !== sha256(target)) throw new Error(`${label} 的 ${name} 与当前源码不一致`);
  }
  assertClientRevision(packageDir, label);
  return installed;
}

const work = mkdtempSync(join(tmpdir(), "dsh-prompt-easymanager-release-"));
try {
  assertClientRevision(ROOT, "源码");
  run(NPM, ["run", "harness:check"]);
  run(NPM, ["test"]);

  // Revision was checked above; skip lifecycle stdout so the manifest is strict JSON.
  const packed = run(NPM, ["pack", "--pack-destination", work, "--ignore-scripts", "--json"]);
  const manifest = JSON.parse(packed.stdout);
  const artifacts = Array.isArray(manifest) ? manifest : Object.values(manifest);
  if (artifacts.length !== 1 || artifacts[0].name !== PKG.name || artifacts[0].version !== PKG.version) throw new Error("npm pack 返回了不符预期的包清单");
  packedFiles = artifacts[0].files.map((file) => file.path);
  if (!packedFiles.includes("index.js") || packedFiles.some((file) => file.startsWith("/") || file.split(/[/\\]/).includes(".."))) throw new Error("发行包文件清单不完整或路径异常");
  const archiveName = artifacts[0].filename;
  const archive = archiveName && join(work, archiveName);
  if (!archive || !existsSync(archive) || !archive.endsWith(`-${PKG.version}.tgz`)) {
    throw new Error(`npm pack 没有生成期望版本的 tgz：${archiveName || "无输出"}`);
  }

  const installRoot = join(work, "install");
  run(NPM, [
    "install",
    "--prefix", installRoot,
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    archive,
  ]);
  const installedDir = join(installRoot, "node_modules", PKG.name);
  assertInstalledPackage(installedDir, "tgz 安装目录");

  // Loading the installed entry catches an incomplete package even when all copied
  // files happen to be present. DSH_HOME is isolated so module startup cannot touch
  // the developer's real profile.
  const probe = join(work, "load-installed.mjs");
  writeFileSync(
    probe,
    `await import(${JSON.stringify(pathToFileURL(join(installedDir, "index.js")).href)});\n`,
    "utf8",
  );
  run(NODE, [probe], {
    env: { ...process.env, DSH_HOME: join(work, "dsh-home") },
  });

  for (const version of DSH_VERSIONS) {
    console.log("验证发行包：DSH " + version);
    const reportPath = join(work, "dsh-acceptance-" + version + ".json");
      const scope = "full";
    const cleanResult = run(NPM, ["run", "test:dsh:clean", "--", version], {
      env: { ...process.env, DSH_TEST_PLUGIN_ROOT: installedDir, DSH_TEST_REPORT: reportPath,
        DSH_TEST_SCOPE: scope },
    });
    console.log(cleanResult.stdout.trim());
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    if (report.hostVersion !== version || report.pluginRoot !== installedDir || (report.scope ?? "full") !== scope || !report.completed || !report.fullyVerified || report.failed !== 0 || report.skipped !== 0 || report.passed < 1) {
      throw new Error("发行验收不完整：必须验证本次 tgz、固定 DSH 版本且零跳过、零失败");
    }
    if (process.env.DSH_RELEASE_REPORT_DIR) {
      mkdirSync(process.env.DSH_RELEASE_REPORT_DIR, { recursive: true });
      writeFileSync(join(process.env.DSH_RELEASE_REPORT_DIR, version + ".json"), JSON.stringify({
        ...report, scope, pluginVersion: PKG.version, artifactSha256: sha256(archive),
        commit: process.env.GITHUB_SHA ?? null,
      }, null, 2));
    }
  }

  assertInstalledPackage(installedDir, "验收后的 tgz 安装目录");
  const configuredDir = process.env.DSH_PROMPT_EASYMANAGER_INSTALL_DIR;
  if (configuredDir) {
    assertInstalledPackage(configuredDir, "指定安装目录");
    console.log(`指定安装目录通过：${configuredDir}`);
  }

  // Preserve the exact bytes that passed acceptance for attaching to the release.
  if (process.env.DSH_RELEASE_ARTIFACT_DIR) {
    mkdirSync(process.env.DSH_RELEASE_ARTIFACT_DIR, { recursive: true });
    const destination = join(process.env.DSH_RELEASE_ARTIFACT_DIR, archiveName);
    copyFileSync(archive, destination);
    writeFileSync(destination + ".sha256", sha256(archive) + "  " + archiveName + "\n");
    console.log("已保存验收通过的 tgz：" + destination);
  }

  console.log(`${process.env.DSH_RELEASE_VERSION ? "单版本发行验收" : "完整发行检查"}通过：${PKG.name}@${PKG.version}；DSH ${DSH_VERSIONS.join(", ")}`);
  console.log(`tgz 可安装并加载：${archive}`);
  console.log(`客户端文件已同步：${clientFiles(ROOT).join(", ")}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}

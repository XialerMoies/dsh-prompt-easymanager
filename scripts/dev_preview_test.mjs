import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";

// Missing/wrong links, corrupt user data and stale runtime must stop a preview.
const dir = mkdtempSync(join(tmpdir(), "em-dev-check-"));
const cli = fileURLToPath(new URL("dev-preview.mjs", import.meta.url));
const host = join(dir, "host"), root = join(dir, "workspace"), home = join(dir, "home");
const profile = join(home, "profiles", "test");
const put = (path, value) => writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
for (const path of [join(host, "lib"), join(root, "scripts", "lib"), join(profile, "node_modules")]) mkdirSync(path, { recursive: true });
put(join(host, "package.json"), { name: "@deepseek-ai/dsh", version: "0.3.0-rc.2" });
put(join(host, "lib", "bin.js"), "process.exit(99)");
put(join(root, "package.json"), { name: "dsh-prompt-easymanager", version: "0.0.0-fixture" });
put(join(root, "index.js"), "export const fixture = true;");
put(join(profile, "package.json"), { dependencies: { "dsh-prompt-easymanager": "link:" + root } });
const args = [cli, "--host", host, "--home", home, "--profile", "test", "--workspace", root, "--port", "3198"];
const run = (...extra) => {
  const result = spawnSync(process.execPath, [...args, ...extra], { encoding: "utf8" });
  assert.match(result.stdout, /^\{/, "检查命令应返回 JSON 诊断结果");
  return { status: result.status, data: JSON.parse(result.stdout) };
};
try {
  const missing = run();
  assert.equal(missing.status, 1);
  assert.match(missing.data.errors.join(" "), /链接/);
  const link = join(profile, "node_modules", "dsh-prompt-easymanager");
  symlinkSync(root, link, process.platform === "win32" ? "junction" : "dir");
  const ready = run();
  assert.equal(ready.status, 0, JSON.stringify(ready.data));
  assert.equal(ready.data.host.version, "0.3.0-rc.2");
  assert.equal(ready.data.runtime.status, "not-checked");
  const stateFile = join(home, "dsh-prompt-easymanager-state.json");
  put(stateFile, "{broken");
  assert.equal(run().status, 1, "损坏数据不启动也不自动重建");
  assert.equal(readFileSync(stateFile, "utf8"), "{broken");
  put(stateFile, {});
  const heartbeat = join(home, "dsh-prompt-easymanager-heartbeat.json");
  put(heartbeat, { phase: "ready", runtime: { pid: process.pid, root, fingerprint: "old" } });
  const stale = run("--running");
  assert.equal(stale.status, 1, "同版本旧源码不能当作最新进程");
  assert.equal(stale.data.runtime.status, "restart-required");
  put(heartbeat, { phase: "ready", runtime: { pid: process.pid, root, fingerprint: ready.data.source.fingerprint } });
  assert.equal(run("--running").data.runtime.status, "ready", "指纹和存活进程均匹配才算已加载");
  put(join(root, "index.js"), "export const fixture = false;");
  assert.equal(run("--running").data.runtime.status, "restart-required", "版本号未变的源码编辑也能被发现");
  const occupied = createServer();
  await new Promise(resolve => occupied.listen(0, "127.0.0.1", resolve));
  try {
    const blocked = run("--start", "--port", String(occupied.address().port));
    assert.equal(blocked.status, 1);
    assert.match(blocked.data.errors.join(" "), /端口已被占用/);
  } finally { await new Promise(resolve => occupied.close(resolve)); }
  put(heartbeat, { phase: "ready", runtime: { pid: process.pid, root: dir, fingerprint: ready.data.source.fingerprint } });
  assert.equal(run("--running").data.runtime.status, "wrong-workspace");
  rmSync(link, { recursive: true });
  symlinkSync(host, link, process.platform === "win32" ? "junction" : "dir");
  assert.equal(run().status, 1, "链接到其他目录时拒绝启动");
  console.log("开发预览检查：链接、数据保护、源码指纹、进程与端口检查通过");
} finally { rmSync(dir, { recursive: true, force: true }); }

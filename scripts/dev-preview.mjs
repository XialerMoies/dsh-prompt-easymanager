// Explicit local paths only. Never installs dependencies or repairs user data.
import { parseArgs } from "node:util";
import { readFileSync, realpathSync, existsSync, openSync, closeSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { sourceIdentity } from "./lib/runtime-identity.mjs";

const read = path => JSON.parse(readFileSync(path, "utf8"));
const same = (a, b) => { try { return realpathSync(a) === realpathSync(b); } catch { return false; } };
const alive = pid => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch { return false; } };
function runtimeCheck(home, source, minimum = 0, expectedPid) {
  let hb;
  try { hb = read(join(home, "dsh-prompt-easymanager-heartbeat.json")); }
  catch { return { status: "missing", reason: "未找到本次加载记录" }; }
  const runtime = hb.runtime;
  if (!runtime || !same(runtime.root, source.root)) return { status: "wrong-workspace", reason: "加载记录来自其他源码目录或旧版插件" };
  if (!alive(runtime.pid) || (expectedPid && runtime.pid !== expectedPid) || (minimum && !(Date.parse(runtime.startedAt) >= minimum))) return { status: "stale", reason: "加载记录不属于本次启动进程" };
  if (runtime.fingerprint !== source.fingerprint) return { status: "restart-required", reason: "源码已变化，需要重启 DSH" };
  return { status: hb.phase === "ready" ? "ready" : "not-ready", pid: runtime.pid, startedAt: runtime.startedAt, reason: hb.phase === "ready" ? null : "插件尚未完成加载" };
}

try {
  const { values: v } = parseArgs({ options: {
    host: { type: "string" }, home: { type: "string" }, profile: { type: "string" }, workspace: { type: "string", default: process.cwd() },
    port: { type: "string", default: "3094" }, running: { type: "boolean" }, start: { type: "boolean" },
  } });
  if (!v.host || !v.home || !v.profile || !/^[\w-]+$/.test(v.profile)) throw new Error("必须指定 --host、--home 和有效的 --profile");
  const port = Number(v.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("端口必须为 1–65535");
  const host = resolve(v.host), home = resolve(v.home), root = resolve(v.workspace);
  const errors = [];
  const hostPackage = read(join(host, "package.json"));
  if (hostPackage.name !== "@deepseek-ai/dsh") throw new Error("--host 不是官方 DSH 包目录");
  if (!existsSync(join(host, "lib", "bin.js"))) errors.push("宿主启动文件缺失");
  const source = sourceIdentity(root);
  const profile = join(home, "profiles", v.profile);
  if (!same(join(profile, "node_modules", "dsh-prompt-easymanager"), root)) errors.push("Profile 的插件链接缺失或指向其他目录；请先通过 DSH 安装本地链接");
  for (const path of [join(profile, "package.json"), join(home, "dsh-prompt-easymanager-state.json"), join(home, "prompts", "catalog.json")]) {
    if (existsSync(path)) { try { const data = read(path); if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(); } catch { errors.push("JSON 配置无法读取：" + path); } }
    else if (path === join(profile, "package.json")) errors.push("Profile 配置缺失");
  }
  const report = { ok: false, host: { root: host, version: hostPackage.version }, home, profile: v.profile, source,
    runtime: v.running ? runtimeCheck(home, source) : { status: "not-checked" }, errors };
  if (v.running && report.runtime.status !== "ready") errors.push(report.runtime.reason);
  if (v.start && !errors.length) {
    const portFree = await new Promise(resolvePort => {
      const server = createServer();
      server.once("error", () => resolvePort(false));
      server.listen(port, "127.0.0.1", () => server.close(() => resolvePort(true)));
    });
    if (!portFree) errors.push("端口已被占用；不会停止或替换现有进程");
    else {
      const req = createRequire(join(host, "package.json"));
      const pluginsRoot = dirname(dirname(dirname(req.resolve("@deepseek-ai/dsh-system-prompt"))));
      const logFile = join(home, "dev-preview.log");
      const fd = openSync(logFile, "a", 0o600);
      const started = Date.now();
      const child = spawn(process.execPath, [join(host, "lib", "bin.js"), "--profile", v.profile, "--port", String(port), "--no-open"], {
        cwd: root, detached: true, windowsHide: true, stdio: ["ignore", fd, fd],
        env: { ...process.env, DSH_HOME: home, DSH_EM_PLUGINS_ROOT: pluginsRoot },
      });
      closeSync(fd);
      let spawnError;
      child.once("error", error => { spawnError = error; });
      for (let i = 0; i < 300; i++) {
        report.runtime = runtimeCheck(home, source, started, child.pid);
        if (report.runtime.status === "ready" || spawnError || child.exitCode !== null) break;
        await delay(100);
      }
      if (report.runtime.status !== "ready") {
        child.kill();
        errors.push(spawnError ? "宿主无法启动" : "本次启动未完成插件加载；请检查本地 dev-preview.log");
      } else { child.unref(); report.url = "http://127.0.0.1:" + port + "/"; }
    }
  }
  report.ok = errors.length === 0;
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
} catch (error) { console.log(JSON.stringify({ ok: false, errors: [String(error.message || error)] })); process.exitCode = 1; }

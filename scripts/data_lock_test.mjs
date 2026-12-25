import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { withDataLock, withDataLockSync, DataBusyError } from "./lib/data-lock.mjs";
import { createStateStore } from "./lib/host-state.mjs";

const dir = mkdtempSync(join(tmpdir(), "dpe-lock-"));
const file = join(dir, "state.json"), moduleUrl = new URL("./lib/data-lock.mjs", import.meta.url).href;
function writer(crash = false) {
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { withDataLock } from ${JSON.stringify(moduleUrl)};
    await withDataLock(process.argv[1], async () => {
      process.send('locked'); await new Promise(resolve => process.once('message', resolve));
      ${crash ? "process.exit(0)" : ""}
    }); process.disconnect();
  `, file], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  return child;
}
let child;
try {
  child = writer(); await once(child, "message");
  assert.throws(() => withDataLockSync(file, () => "bad"), DataBusyError, "另一真实进程持锁时拒绝写入");
  await assert.rejects(withDataLock(file, () => "bad", { timeoutMs: 40 }), DataBusyError);
  const exit = once(child, "exit"); child.send("done"); await exit;
  assert.equal(await withDataLock(file, () => withDataLockSync(file, () => "nested")), "nested");
  child = writer(true); await once(child, "message");
  const crashed = once(child, "exit"); child.send("crash"); await crashed;
  assert.equal(withDataLockSync(file, () => "recovered"), "recovered", "仅回收已确认进程退出的锁");
  const a = createStateStore({ stateFile: file }), b = createStateStore({ stateFile: file });
  a.readState(); b.readState(); a.writeState({ assignments: { a: null } }, { strict: true });
  assert.throws(() => b.writeState({ assignments: { b: null } }, { strict: true }), /其他进程修改/);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).assignments, { a: null });
  b.readState(); assert.equal(b.writeState({ assignments: { a: null, b: null } }, { strict: true }).ok, true);
  const outside = new Promise(resolve => setTimeout(() => {
    // Simulate an old plugin that does not participate in the lock, then a GET.
    const state = JSON.parse(readFileSync(file, "utf8")); state.assignments.external = null;
    writeFileSync(file, JSON.stringify(state)); a.readState(); resolve();
  }, 5));
  await withDataLock(file, async () => {
    const before = a.readState(); await outside;
    assert.throws(() => a.writeState({ assignments: before.assignments }, { strict: true }), /其他进程修改/, "无关 GET 不能抬高保存事务的版本");
  });
  assert.equal(JSON.parse(readFileSync(file, "utf8")).assignments.external, null);
  // An inherited async context cannot keep using a released lease.
  let later;
  await withDataLock(file, async () => { later = new Promise(resolve => setTimeout(() => resolve(() => withDataLockSync(file, () => "bad")), 5)); });
  const callback = await later;
  child = writer(); await once(child, "message");
  assert.throws(callback, DataBusyError);
  const done = once(child, "exit"); child.send("done"); await done;
  mkdirSync(file + ".lock");
  writeFileSync(file + ".lock/owner.json", "broken");
  assert.throws(() => withDataLockSync(file, () => "bad"), DataBusyError, "不猜测损坏锁的所有者");
  console.log("跨进程数据保护：11 assertions passed（真实子进程、崩溃回收、陈旧写拒绝、并发读取、损坏锁）");
} finally { if (child?.connected) child.kill(); rmSync(dir, { recursive: true, force: true }); }

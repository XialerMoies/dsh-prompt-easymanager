import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, readFileSync, writeFileSync, unlinkSync, rmdirSync, rmSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";

const ownership = new AsyncLocalStorage();
export const dataLockContext = file => ownership.getStore()?.get(resolve(file));
export class DataBusyError extends Error {
  constructor() { super("另一个进程正在保存数据，本次未写入。请稍后重试，草稿会保留。"); this.status = 409; this.outcome = "data-busy"; }
}
function acquire(file) {
  const path = resolve(file) + ".lock", token = randomUUID();
  mkdirSync(dirname(path), { recursive: true });
  // Serialize acquisition and dead-owner reclamation, including normal acquisitions.
  // An interrupted claim without ownership evidence is deliberately not guessed away.
  const claim = path + ".claim";
  try { mkdirSync(claim); }
  catch (error) { if (error.code === "EEXIST") throw new DataBusyError(); throw error; }
  try {
    try { mkdirSync(path); }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        const owner = JSON.parse(readFileSync(path + "/owner.json", "utf8"));
        if (owner.host !== hostname() || !Number.isInteger(owner.pid) || owner.pid <= 0) throw new DataBusyError();
        try { process.kill(owner.pid, 0); throw new DataBusyError(); }
        catch (probe) { if (probe.code !== "ESRCH") throw new DataBusyError(); }
        rmSync(path, { recursive: true });
        mkdirSync(path);
      } catch { throw new DataBusyError(); }
    }
    try { writeFileSync(path + "/owner.json", JSON.stringify({ pid: process.pid, host: hostname(), token }), { flag: "wx", mode: 0o600 }); }
    catch (error) { try { rmdirSync(path); } catch {} throw error; }
  } finally { rmdirSync(claim); }
  return () => {
    const owner = JSON.parse(readFileSync(path + "/owner.json", "utf8"));
    if (owner.token !== token) throw new Error("数据锁所有者变化，未删除锁");
    unlinkSync(path + "/owner.json"); rmdirSync(path);
  };
}
export function withDataLockSync(file, run) {
  const key = resolve(file), held = ownership.getStore();
  if (held?.get(key)?.active) return run();
  const release = acquire(key);
  const lease = { active: true };
  try { return ownership.run(new Map([...(held ?? []), [key, lease]]), run); }
  finally { lease.active = false; release(); }
}
export async function withDataLock(file, run, { timeoutMs = 3000 } = {}) {
  const key = resolve(file), held = ownership.getStore();
  if (held?.get(key)?.active) return run();
  let release;
  const deadline = Date.now() + timeoutMs;
  while (!release) {
    try { release = acquire(key); }
    catch (error) {
      if (!(error instanceof DataBusyError) || Date.now() >= deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
  }
  const lease = { active: true };
  try { return await ownership.run(new Map([...(held ?? []), [key, lease]]), run); }
  finally { lease.active = false; release(); }
}

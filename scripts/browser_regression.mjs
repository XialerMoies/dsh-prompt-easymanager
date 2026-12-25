// Both external and built-in CDP run the same page suite.
import { writeFileSync } from "node:fs";
import { browserRegression } from "./lib/browser-regression.mjs";

if (process.argv.includes("--print-page-suite")) {
  console.log(`(${browserRegression.toString()})()`);
  process.exit(0);
}
const port = Number(process.env.BROWSER_CDP_PORT || 9222);
const url = process.env.DSH_URL;
if (!url || !Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("请设置 DSH_URL（本地 DSH 页面）和有效的 BROWSER_CDP_PORT。");
  process.exit(2);
}
let socket;
try {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error(`调试端点 HTTP ${res.status}。内置浏览器可通过 CDP capability 执行 --print-page-suite 输出的同一套测试。`);
  const pages = await res.json();
  if (!Array.isArray(pages)) throw new Error("调试端点应返回 target 数组。");
  // Never navigate an unrelated user tab as a fallback.
  const page = pages.find(p => p.type === "page" && p.url?.split("?")[0] === url.split("?")[0] && p.webSocketDebuggerUrl);
  if (!page) throw new Error("没有找到 DSH_URL 对应的浏览器标签页，请先打开该地址。");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  const pending = new Map();
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data), task = pending.get(message.id);
    if (!task) return;
    pending.delete(message.id); clearTimeout(task.timer);
    if (message.error) task.reject(new Error(message.error.message));
    else task.resolve(message.result);
  });
  socket.addEventListener("close", () => {
    for (const task of pending.values()) { clearTimeout(task.timer); task.reject(new Error("浏览器调试连接已关闭")); }
    pending.clear();
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("浏览器调试连接超时")), 5000);
    socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener("error", () => { clearTimeout(timer); reject(new Error("浏览器调试连接失败")); }, { once: true });
  });
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(1); reject(new Error("浏览器回归超时，请核对测试清理结果")); }, 180000);
    pending.set(1, { resolve, reject, timer });
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: {
      expression: `(${browserRegression.toString()})()`, awaitPromise: true, returnByValue: true,
    } }));
  });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  const report = result.result?.value;
  if (!report || typeof report.ok !== "boolean") throw new Error("浏览器没有返回有效的验收报告");
  writeFileSync(process.env.BROWSER_SNAPSHOT || "browser-regression-snapshot.json", JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
} catch (error) {
  console.error(`浏览器回归未通过：${error.message}`);
  process.exitCode = 1;
} finally {
  socket?.close();
}

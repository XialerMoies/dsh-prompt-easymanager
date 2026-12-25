// Exercise the real CLI against local HTTP endpoints. Never launch a browser or touch DSH data.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./browser_regression.mjs", import.meta.url));
const run = (port, args = []) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [script, ...args], { windowsHide: true,
    env: { ...process.env, DSH_URL: "http://127.0.0.1:3080/", BROWSER_CDP_PORT: String(port) } });
  let output = "";
  const timer = setTimeout(() => { child.kill(); reject(new Error("浏览器预检测试超时")); }, 10000);
  child.stdout.on("data", data => { output += data; });
  child.stderr.on("data", data => { output += data; });
  child.once("error", error => { clearTimeout(timer); reject(error); });
  child.once("exit", code => { clearTimeout(timer); resolve({ code, output }); });
});

let response = { status: 404, body: "not found" }, requests = 0;
const server = createServer((req, res) => {
  requests++;
  assert.equal(req.url, "/json/list");
  res.writeHead(response.status, { "content-type": "application/json" });
  res.end(response.body);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
try {
  for (const [status, body, expected] of [
    [404, "not found", /HTTP 404.*CDP capability/],
    [200, "{}", /应返回 target 数组/],
    [200, "[]", /没有找到 DSH_URL/],
    [200, JSON.stringify([{ type: "page", url: "https://example.com/", webSocketDebuggerUrl: "ws://127.0.0.1:1" }]), /没有找到 DSH_URL/],
    [200, "not json", /JSON/],
  ]) {
    response = { status, body };
    const result = await run(port);
    assert.equal(result.code, 1);
    assert.match(result.output, expected);
    assert.doesNotMatch(result.output, /at file:\/\//, "环境问题应输出诊断而非调用栈");
  }
  const before = requests;
  const printed = await run(port, ["--print-page-suite"]);
  assert.equal(printed.code, 0);
  assert.equal(requests, before, "导出内置浏览器用的测试不连接 CDP 端口");
  assert.doesNotThrow(() => new Function(`return ${printed.output}`), "导出的测试可在页面中解析");
  console.log("浏览器预检：5 种失败路径与共用页面测试导出通过；未启动浏览器或调用模型");
} finally {
  await new Promise(resolve => server.close(resolve));
}

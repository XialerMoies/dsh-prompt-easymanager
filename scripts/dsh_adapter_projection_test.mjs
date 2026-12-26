// Installed official adapter, intercepted HTTP, fixed SSE response; never reads a user connection.
import assert from "node:assert/strict";
import { createFixtureAgent } from "./dsh_runtime_helpers.mjs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { resolve, join } from "node:path";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
const previousHome = process.env.DSH_HOME;
const home = mkdtempSync(join(tmpdir(), "em-projection-"));
process.env.DSH_HOME = home;
const root = resolve(process.env.DSH_TEST_HOST || "D:/Node/node_global/node_modules/@deepseek-ai/dsh");
const requireHost = createRequire(join(root, "package.json"));
const host = name => import(pathToFileURL(requireHost.resolve("@deepseek-ai/" + name)).href);
const { Context } = await host("cordis");
const { createLaunchEnvironmentSnapshot } = await host("dsh-launch-environment");
const { createSystemMessage, createUserMessage, createAssistantMessage } = await host("dsh-llm");
const ctx = new Context();
ctx.baseUrl = pathToFileURL(join(root, "package.json")).href;
ctx.provide("launchEnvironment", createLaunchEnvironmentSnapshot([{ source: "process", values: { EM_FIXTURE_KEY: "synthetic-offline-key" } }]));
const wires = [], originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  assert.equal(url.origin, "http://fixture.invalid", "拒绝一切外部网络请求");
  const body = init?.body ?? await input.text();
  wires.push(JSON.parse(body));
  const events = url.pathname.includes("messages") ? [
    { type: "message_start", message: { id: "msg_fixture", type: "message", role: "assistant", model: "fixture-history", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "fixed visible reply" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  ] : [
    { id: "fixture", object: "chat.completion.chunk", created: 0, model: "fixture", choices: [{ index: 0, delta: { role: "assistant", content: "fixed visible reply" }, finish_reason: null }] },
    { id: "fixture", object: "chat.completion.chunk", created: 0, model: "fixture", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } },
  ];
  return new Response(events.map(event => (event.type ? "event: " + event.type + "\n" : "") + "data: " + JSON.stringify(event) + "\n\n").join("") + (url.pathname.includes("messages") ? "" : "data: [DONE]\n\n"), { headers: { "content-type": "text/event-stream" } });
};
try {
  const llmModule = await host("dsh-llm");
  await ctx.plugin(llmModule.default ?? llmModule).await();
  const pi = await host("dsh-llm-pi-ai");
  await ctx.plugin(pi, { providers: { "em-offline": {
    api: "openai-completions", baseURL: "http://fixture.invalid/v1", apiKeyEnv: "EM_FIXTURE_KEY",
    retryPolicy: { mode: "normal", maxRetries: 0 },
    models: [
      { id: "fixture", name: "Fixture", contextWindow: 8192, maxTokens: 512, reasoningEfforts: false, input: ["text"] },
    ],
  }, "em-history": {
    api: "anthropic-messages", baseURL: "http://fixture.invalid", apiKeyEnv: "EM_FIXTURE_KEY",
    retryPolicy: { mode: "normal", maxRetries: 0 },
    models: [{ id: "fixture-history", name: "Fixture history", contextWindow: 8192, maxTokens: 512, reasoningEfforts: false, input: ["text"], compat: { supportsMidConvoSystemMessages: true } }],
  } } }).await();
  const llm = ctx.get("llm"), text = text => [{ type: "text", text }];
  const messages = [createSystemMessage("FIRST SYSTEM", { kind: "fixture" }),
    createUserMessage({ content: text("user fixture"), source: { kind: "human" } }),
    createAssistantMessage({ content: text("previous reply"), source: { kind: "fixture" } }),
    createSystemMessage("REPLACEMENT SYSTEM", { kind: "fixture" })];
  const chunks = [];
  for await (const chunk of llm.stream({ provider: "em-offline", model: "fixture", sessionId: "em-offline", messages })) chunks.push(chunk);
  assert.equal(wires.length, 1, JSON.stringify(chunks));
  assert.equal(wires[0].messages[0].role, "system");
  assert.match(JSON.stringify(wires[0].messages[0].content), /FIRST SYSTEM/);
  const update = wires[0].messages.find(message => JSON.stringify(message.content).includes("REPLACEMENT SYSTEM"));
  assert.equal(update.role, "user");
  assert.match(JSON.stringify(update.content), /<system-reminder>/);
  assert.equal(chunks.filter(chunk => chunk.type === "text-delta").map(chunk => chunk.text).join(""), "fixed visible reply");
  assert.equal((await llm.resolveModelInfo("em-offline", "fixture")).systemPromptUpdate, undefined);
  const historyChunks = [];
  for await (const chunk of llm.stream({ provider: "em-history", model: "fixture-history", sessionId: "em-history", messages })) historyChunks.push(chunk);
  assert.equal(wires.length, 2, JSON.stringify(historyChunks));
  assert.equal((await llm.resolveModelInfo("em-history", "fixture-history")).systemPromptUpdate, "in-history");
  const historyUpdate = wires.at(-1).messages.find(message => JSON.stringify(message.content).includes("REPLACEMENT SYSTEM"));
  assert.equal(historyUpdate.role, "system");
  assert.equal(JSON.stringify(historyUpdate.content).includes("<system-reminder>"), false);
  assert.match(JSON.stringify(wires.at(-1).system), /FIRST SYSTEM/, "声明能力也不删除旧历史");
  assert.equal(historyChunks.filter(chunk => chunk.type === "text-delta").map(chunk => chunk.text).join(""), "fixed visible reply");
  console.log("官方 pi-ai 请求投影通过：提醒降级、in-history、HTTP 正文与固定回复；零外网");

  // The actual AgentLoop + EM routes + official adapter, not hand-built updates.
  mkdirSync(join(home, "prompts"));
  writeFileSync(join(home, "prompts/catalog.json"), '{"version":1,"prompts":[]}');
  for (const [name, config] of [["dsh-session-data-persisted", {}], ["dsh-session-projection", {}], ["dsh-session-store", {}], ["dsh-agent", {}],
    ["dsh-system-prompt", { includeHarnessIdentity: false }], ["dsh-tools", {}], ["dsh-tool-registry-native", {}], ["dsh-agent-loop", { maxParallelToolCalls: 1 }]]) {
    const mod = await host(name); await ctx.plugin(mod.default ?? mod, config).await();
  }
  const routes = new Map();
  ctx.provide("connection", { fetch: { register: route => { routes.set(route.path, route.fetch); return () => routes.delete(route.path); } } });
  await ctx.plugin(await import("../index.js")).await();
  const route = async (path, body) => {
    const url = new URL("http://fixture/api/prompt-easymanager/" + path);
    const response = await routes.get(url.pathname)(new Request(url, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    const data = await response.json(); assert.equal(response.status, 200, JSON.stringify(data)); return data;
  };
  const human = () => createUserMessage({ content: text("return the fixed fixture reply"), source: { kind: "human" } });
  let lifecycleCalls = 0;
  for (const [provider, model, midRole] of [["em-offline", "fixture", "user"], ["em-history", "fixture-history", "system"]]) {
    const sid = "em-projection-" + provider;
    const agent = await createFixtureAgent(ctx, sid, { provider, model }, { cwd: home });
    agent.ctx.tools.restrict({ allow: [] });
    const prefix = "EM_" + provider.toUpperCase().replaceAll("-", "_");
    async function preset(suffix) {
      const id = (prefix + "_" + suffix).toLowerCase();
      await route("edit", { action: "upsert", prompt: { id, name: id, category: "domain", mode: "append", order: 950, text: prefix + "_" + suffix } });
      return { ...(await route("presets", { action: "save", name: id, prompts: [id] })), promptId: id };
    }
    const first = await preset("FIRST"), second = await preset("SECOND");
    const apply = id => route("presets?session=" + sid, { action: "apply", id, target: "session" });
    const review = () => route("state?review=1&session=" + sid);
    async function run(expected) {
      const start = wires.length;
      agent.followup(human()); await agent.whenIdle();
      assert.equal(wires.length, start + 1, "每个场景只调用一次固定响应"); lifecycleCalls++;
      const result = await review();
      assert.equal(result.evidence.comparison.status, "matched", JSON.stringify(result.evidence.comparison));
      assert.equal(result.evidence.reply.text, "fixed visible reply");
      assert.equal(result.evidence.adherence.status, "unverified", "固定响应从不算模型遵循证据");
      assert.equal(result.evidence.request.projection.status, "unobserved", "离线 HTTP 测试不冒充日常连接的在线抓包");
      if (expected) assert.ok(JSON.stringify(wires.at(-1)).includes(expected), expected);
      assert.equal(wires.at(-1).tools?.length ?? 0, 0, "所有生命周期请求禁用工具");
      return wires.at(-1);
    }
    await apply(first.id);
    assert.equal((await review()).evidence.comparison.status, "unobserved");
    await run(prefix + "_FIRST");
    await apply(second.id);
    assert.equal((await review()).evidence.comparison.status, "different");
    let wire = await run(prefix + "_SECOND");
    let update = wire.messages.find(m => JSON.stringify(m.content).includes(prefix + "_SECOND"));
    assert.equal(update.role, midRole, "真实切换通知遵循当前适配器的角色投影");
    assert.equal(JSON.stringify(update.content).includes("<system-reminder>"), midRole === "user");
    assert.ok(JSON.stringify(wire).includes(prefix + "_FIRST"), "切换后旧正文仍在历史");
    await route("edit", { action: "upsert", prompt: { id: second.promptId, name: second.promptId, category: "domain", mode: "append", order: 950, text: prefix + "_EDITED" } });
    assert.equal((await review()).evidence.comparison.status, "different");
    wire = await run(prefix + "_EDITED");
    update = wire.messages.find(m => JSON.stringify(m.content).includes(prefix + "_EDITED"));
    assert.equal(update.role, midRole, "编辑正文也经过相同投影");
    await route("assign", { sessionId: sid, presetId: null });
    wire = await run("no longer apply");
    assert.ok(JSON.stringify(wire).includes(prefix + "_EDITED"), "撤回通知不删除已发送的历史正文");
    await route("presets", { action: "apply", id: first.id, target: "global" });
    await route("assign", { sessionId: sid, follow: true });
    await run(prefix + "_FIRST");
    await route("global", { enabled: false });
    assert.equal((await review()).evidence.comparison.status, "different");
    await run("no longer apply");
    const freshId = sid + "-fresh";
    const fresh = await createFixtureAgent(ctx, freshId, { provider, model }, { cwd: home });
    await route("assign", { sessionId: freshId, presetId: second.id });
    fresh.ctx.tools.restrict({ allow: [] });
    const start = wires.length; fresh.followup(human()); await fresh.whenIdle();
    assert.equal(wires.length, start + 1); lifecycleCalls++;
    assert.ok(JSON.stringify(wires.at(-1)).includes(prefix + "_EDITED"), "新会话首轮使用最新正文");
    assert.equal(JSON.stringify(wires.at(-1)).includes(prefix + "_FIRST"), false, "新会话没有旧预设历史");
  }
  console.log(`EM → AgentLoop → 官方适配器：两种投影、切换/编辑/撤回/全局关闭/新会话，共 ${lifecycleCalls} 次固定 HTTP 回复；零外网`);
} finally {
  globalThis.fetch = originalFetch;
  try { await ctx.fiber.dispose(); }
  finally { if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome; rmSync(home, { recursive: true, force: true }); }
}

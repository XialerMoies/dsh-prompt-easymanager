// Installed official adapter, intercepted HTTP, fixed SSE response; never reads a user connection.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { resolve, join } from "node:path";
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
} finally { globalThis.fetch = originalFetch; await ctx.fiber.dispose(); }

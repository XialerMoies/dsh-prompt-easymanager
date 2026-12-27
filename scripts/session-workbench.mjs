// Isolated multi-turn artifact acceptance; live use requires explicit opt-in.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { createFixtureAgent } from "./dsh_runtime_helpers.mjs";
import { sessionWorkbenchPlan, phasePrompt, presetReportText, createWorkbenchFiles, gradeSessionPhase } from "./lib/session-workbench.mjs";
import { inspectDelivery, projectWireBody } from "./lib/live-dialogue-evidence.mjs";

const args = process.argv.slice(2);
const plan = sessionWorkbenchPlan({ maxCalls: Number(process.env.EM_SESSION_MAX_CALLS || 20), maxTokens: Number(process.env.EM_SESSION_MAX_TOKENS || 768) });
if (args.length === 1 && args[0] === "--plan") { console.log(JSON.stringify(plan, null, 2)); process.exit(0); }
const live = args[0] === "--allow-model-requests";
if (!(args[0] === "--offline" && args.length === 2) && !(live && [6, 7].includes(args.length))) {
  console.error("Usage: npm run bench:session -- --plan | --offline <installed-host> | --allow-model-requests <installed-host> <profile-patch> <credentials> <provider> <model> [in-history|reminder]");
  process.exit(2);
}
const hostRoot = resolve(args[1]), req = createRequire(join(hostRoot, "package.json"));
const host = name => import(pathToFileURL(req.resolve("@deepseek-ai/" + name)).href);
const home = mkdtempSync(join(tmpdir(), "em-session-workbench-"));
process.env.DSH_HOME = home;
process.env.DSH_PROMPT_EASYMANAGER_CATALOG = join(home, "prompts/catalog.json");
mkdirSync(join(home, "prompts"));
writeFileSync(process.env.DSH_PROMPT_EASYMANAGER_CATALOG, '{"version":1,"prompts":[]}');
const files = createWorkbenchFiles(join(home, "work"));
const sha = value => createHash("sha256").update(value).digest("hex");
const hash = file => sha(readFileSync(file));
const originals = [];
const report = { kind: live ? "real-model" : "fixture", plan, hostVersion: JSON.parse(readFileSync(join(hostRoot, "package.json"))).version,
  completed: false, networkCalls: 0, adapterCalls: 0, phases: [], modelAdherence: "unverified", runtimeEvidence: "pending" };
const reportFile = join(home, "report.json");
const save = () => writeFileSync(reportFile, JSON.stringify(report, null, 2) + "\n");
const { Context } = await host("cordis");
const ctx = new Context(); ctx.baseUrl = pathToFileURL(join(hostRoot, "package.json")).href;
const fetchOriginal = globalThis.fetch;
let phase, step = 0, toolSerial = 0, secret = "", connection;
const envelopes = [], wires = [];
let provider = "em-workbench", model = "fixture";
const within = async (promise, ms = 90000) => {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Workbench timeout; stopped")), ms); })]); }
  finally { clearTimeout(timer); }
};
globalThis.fetch = async (input, init) => {
  assert.ok(live && connection, "Offline workbench rejects all network requests");
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  assert.equal(url.origin, new URL(connection.baseURL).origin, "Unexpected network destination");
  assert.equal((init?.method || input.method || "GET").toUpperCase(), "POST");
  const body = JSON.parse(init?.body ?? await input.clone().text());
  assert.ok(report.networkCalls < plan.maxCalls, "Network call budget exhausted");
  assert.equal(body.max_output_tokens ?? body.max_tokens ?? body.max_completion_tokens, plan.maxTokens, "Unexpected output cap");
  assert.ok(JSON.stringify(body).length <= 500000, "Input too large");
  const names = body.tools?.map(tool => tool.name || tool.function?.name) || [];
  assert.ok(names.every(name => ["read_file", "write_file", "run_checks"].includes(name)), "Unexpected tool");
  // Persist before forwarding: even failed/aborted requests consume the budget.
  report.networkCalls++;
  report.pendingRequest = { phase: phase.id, inputSha256: sha(JSON.stringify(body)), outputLimit: plan.maxTokens, tools: names };
  save();
  const response = await fetchOriginal(input, { ...init, redirect: "error" });
  wires.push({ phase: phase.id, status: response.status, body: projectWireBody(body) });
  assert.ok(response.ok, "Provider HTTP " + response.status);
  return response;
};
try {
  if (live) {
    const { parse } = req("yaml");
    const [, , configFile, credentialsFile] = args;
    provider = args[4]; model = args[5];
    for (const file of [configFile, credentialsFile]) originals.push({ file: resolve(file), hash: hash(file) });
    const rows = parse(readFileSync(configFile, "utf8"), { logLevel: "silent" });
    connection = structuredClone(rows.find(row => /dsh-llm-pi-ai$/.test(row.name || ""))?.config?.providers?.[provider]);
    assert.ok(connection?.models?.some(item => item.id === model), "Select an explicitly configured provider/model");
    assert.ok(["openai-responses", "openai-completions", "anthropic-messages"].includes(connection.api), "Unverified provider API");
    secret = parse(readFileSync(credentialsFile, "utf8"), { logLevel: "silent" }).refs?.[connection.apiKeyEnv];
    assert.ok(typeof secret === "string" && secret.length > 0, "Missing configured credential reference");
    const { createLaunchEnvironmentSnapshot } = await host("dsh-launch-environment");
    ctx.provide("launchEnvironment", createLaunchEnvironmentSnapshot([{ source: "process", values: { [connection.apiKeyEnv]: secret } }]));
    connection.retryPolicy = { mode: "normal", maxRetries: 0 };
    connection.timeoutMs = 60000; connection.streamIdleTimeoutMs = 30000;
  }
  for (const [name, config] of [["dsh-session-data-persisted", {}], ["dsh-session-projection", {}], ["dsh-session-store", {}], ["dsh-agent", {}],
    ["dsh-system-prompt", {}], ["dsh-tools", {}], ["dsh-tool-registry-native", {}], ["dsh-llm", {}], ["dsh-agent-loop", { maxParallelToolCalls: 1 }]]) {
    const mod = await host(name); await within(ctx.plugin(mod.default ?? mod, config).await(), 20000);
  }
  const { LlmAdapter, createUserMessage } = await host("dsh-llm");
  if (live) await within(ctx.plugin(await host("dsh-llm-pi-ai"), { providers: { [provider]: connection } }).await(), 20000);
  else {
    class FixtureAdapter extends LlmAdapter {
      async *stream() {
        assert.ok(report.adapterCalls < plan.maxCalls, "Fixture call cap exhausted"); report.adapterCalls++;
        const calls = step === 0 ? [["read_file", { path: "README.md" }], ["read_file", { path: "rules.json" }], ["write_file", { path: "rules.json", text: JSON.stringify(phase.rules) }]]
          : step === 1 ? [["run_checks", {}]] : step === 2 && phase.report ? [["write_file", { path: phase.report, text: "EM_PHASE=" + phase.id }]] : [];
        step++;
        if (calls.length) {
          for (const [index, [name, value]] of calls.entries()) {
            const block = { type: "tool-call", id: "em-tool-" + ++toolSerial, name, arguments: JSON.stringify(value) };
            yield { type: "block-start", index, blockType: "tool-call" };
            yield { type: "block-end", index, block };
          }
          yield { type: "finish", reason: { kind: "tool-calls" } };
        } else {
          const text = "Fixture tools completed; not a model result.";
          yield { type: "block-start", index: 0, blockType: "text" };
          yield { type: "text-delta", index: 0, text };
          yield { type: "block-end", index: 0, block: { type: "text", text } };
          yield { type: "finish", reason: { kind: "stop" } };
        }
      }
    }
    ctx.get("llm").registerAdapter([provider], new FixtureAdapter());
  }
  for (const [name, properties, required, execute] of [
    ["read_file", { path: { type: "string" } }, ["path"], args => files.read(args.path)],
    ["write_file", { path: { type: "string" }, text: { type: "string" } }, ["path", "text"], args => files.write(args.path, args.text)],
    ["run_checks", {}, [], () => JSON.stringify(files.checks())],
  ]) ctx.get("tools").register({ name, description: name === "run_checks" ? "验证当前实际文件并生成 export.csv。失败须修复后重跑。" : "仅访问隔离工作区允许的文件；不能访问宿主或用户文件。",
    parameters: { type: "object", properties, required, additionalProperties: false }, output: { schema: { type: "string" }, render: value => String(value) }, execute });
  const routes = new Map();
  ctx.provide("connection", { fetch: { register: route => { routes.set(route.path, route.fetch); return () => routes.delete(route.path); } } });
  await within(ctx.plugin(await import("../index.js")).await(), 20000);
  const route = async (path, body) => {
    const url = new URL("http://fixture/api/prompt-easymanager/" + path);
    const response = await routes.get(url.pathname)(new Request(url, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    const data = await response.json(); assert.equal(response.status, 200, path + " failed"); return data;
  };
  const presets = {};
  for (const [id, file] of [["a", "report-a.md"], ["b", "report-b.md"]]) {
    await route("edit", { action: "upsert", prompt: { id: "em-workbench-" + id, name: id, category: "domain", mode: "append", order: 950, text: presetReportText(file) } });
    presets[id] = (await route("presets", { action: "save", name: "Workbench " + id, prompts: ["em-workbench-" + id] })).id;
  }
  const info = await ctx.get("llm").resolveModelInfo(provider, model);
  report.updateMode = live ? info.systemPromptUpdate || "not-declared" : "fixture-not-provider";
  if (live && args[6]) {
    assert.ok(["in-history", "reminder"].includes(args[6]), "Invalid expected projection mode");
    assert.equal(info.systemPromptUpdate || "reminder", args[6], "Connection mode mismatch; no requests sent");
  }
  const options = { provider, model, maxTokens: plan.maxTokens };
  const efforts = info.reasoning?.efforts?.map(item => item.id) || [];
  if (efforts.length) options.reasoningEffort = ["off", "none", "minimal", "low"].find(value => efforts.includes(value)) ?? efforts[0];
  const agent = await within(createFixtureAgent(ctx, "em-workbench-session", options, { cwd: join(home, "work") }), 20000);
  agent.ctx.tools.restrict({ allow: ["read_file", "write_file", "run_checks"] });
  ctx.on("llm/stream", function (options, next) {
    envelopes.push({ phase: phase.id, sessionId: options.sessionId, messages: options.messages.map(message => ({ role: message.role,
      content: typeof message.content === "string" ? [{ type: "text", text: message.content }]
        : (Array.isArray(message.content) ? message.content : []).filter(block => block.type === "text").map(block => ({ type: "text", text: block.text })),
      ...(message.source?.kind === "system-prompt" ? { source: structuredClone(message.source) } : {}),
    })) });
    return next();
  });
  const review = () => route("state?review=1&session=" + agent.id);
  for (phase of plan.phases) {
    if (["initial", "switch"].includes(phase.id)) await route("presets?session=" + agent.id, { action: "apply", id: presets[phase.preset], target: "session" });
    if (phase.id === "withdraw") await route("assign", { sessionId: agent.id, presetId: null });
    if (phase.id === "global") { await route("presets", { action: "apply", id: presets.a, target: "global" }); await route("assign", { sessionId: agent.id, follow: true }); }
    if (phase.id === "close") await route("global", { enabled: false });
    const before = files.snapshot(); files.begin(phase); step = 0;
    const assembly = await ctx.get("systemPrompt").assemble({ agent, scope: agent, session: agent.session });
    const active = assembly.sections.filter(section => section.text?.trim() && !section.retire);
    report.pendingPhase = phase.id; save();
    agent.followup(createUserMessage({ content: [{ type: "text", text: phasePrompt(phase) }], source: { kind: "human" } }));
    await within(agent.whenIdle());
    const evidence = (await review()).evidence;
    const after = files.snapshot(), trace = structuredClone(files.trace);
    const end = agent.session.snapshotEvents().filter(event => event.type === "turn/end").at(-1)?.data;
    const termination = end?.reason?.kind || "unknown";
    const transport = { assemblyVsRequest: evidence.comparison, update: evidence.update, requestProjection: evidence.request?.projection,
      note: "具名段落比较与适配器投影分开；不是模型遵循成绩。" };
    const phaseEnvelopes = envelopes.filter(item => item.phase === phase.id), phaseWires = wires.filter(item => item.phase === phase.id);
    transport.httpProjection = live && phaseEnvelopes[0] && phaseWires[0]
      ? inspectDelivery({ envelope: phaseEnvelopes[0], wire: phaseWires[0], active, updateMode: info.systemPromptUpdate === "in-history" ? "in-history" : "reminder" })
      : { status: "unobserved", reason: "固定适配器不发送 HTTP；两种官方投影由 test:dsh:projection 独立验证。" };
    const result = { id: phase.id, termination, before, after, trace, transport, reply: evidence.reply?.text,
      requests: phaseEnvelopes, http: phaseWires,
      grade: gradeSessionPhase({ phase, before, after, trace, transport, kind: report.kind }) };
    report.phases.push(result); delete report.pendingRequest; delete report.pendingPhase; save();
    if (termination !== "completed") throw new Error("Turn did not complete: " + JSON.stringify(end?.error || end?.reason || termination));
    assert.ok(result.grade.functional, "Artifact checks failed; further phases stopped");
    // A report-rule failure is an observed behavior result, not a transport failure.
  }
  report.completed = true;
  report.runtimeEvidence = report.phases.every(value => value.grade.functional) ? "passed" : "failed";
  report.modelAdherence = live ? report.phases.every(value => value.grade.reportRule) ? "passed-sample" : "failed-sample" : "unverified";
} catch (error) {
  report.error = String(error?.message || error).split(secret || "\0").join("[redacted]"); process.exitCode = 1;
  report.partialArtifacts = files.snapshot(); report.partialTrace = files.trace;
} finally {
  globalThis.fetch = fetchOriginal;
  try { await ctx.fiber.dispose(); } finally {
    report.originalFilesUnchanged = originals.every(item => hash(item.file) === item.hash);
    if (!report.originalFilesUnchanged) process.exitCode = 1;
    save();
    console.log(JSON.stringify({ completed: report.completed, kind: report.kind, phases: report.phases.length, networkCalls: report.networkCalls,
      adapterCalls: report.adapterCalls, modelAdherence: report.modelAdherence, error: report.error }));
    console.log("Evidence: " + reportFile);
  }
}

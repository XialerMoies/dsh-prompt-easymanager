// Explicitly opted-in network comparison of benign work tasks, in separate processes.
import assert from "node:assert/strict";
import { createFixtureAgent } from "./dsh_runtime_helpers.mjs";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { comparisonPlan, assertWireBudget, gradeWork, summarizeWork, summarizePairs, workOutcome } from "./lib/work-comparison.mjs";
import { projectWireBody } from "./lib/live-dialogue-evidence.mjs";

const args = process.argv.slice(2);
const plan = comparisonPlan({ suite: process.env.DPE_COMPARE_SUITE || 'behavior', rounds: Number(process.env.DPE_COMPARE_ROUNDS || 1),
  taskLimit: Number(process.env.DPE_COMPARE_TASKS || 2), maxTokens: Number(process.env.DPE_COMPARE_MAX_TOKENS || 256) });
if (args[0] === '--plan' && args.length === 1) { console.log(JSON.stringify(plan, null, 2)); process.exit(0); }
const preflight = args[0] === '--preflight';
if ((!preflight && args[0] !== "--allow-model-requests") || ![7, 11].includes(args.length)) {
  console.error("Usage: node scripts/live_work_comparison.mjs --plan | (--preflight | --allow-model-requests) <installed-host> <purge-package> <profile-patch> <credentials> <provider> <model>");
  process.exit(2);
}
const [, hostArg, purgeArg, configArg, credentialsArg, provider, model, worker, mode, resultRoot, taskId] = args;
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const json = file => JSON.parse(readFileSync(file, "utf8"));
const save = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
const hostRoot = resolve(hostArg), purgeRoot = resolve(purgeArg), pluginRoot = fileURLToPath(new URL("..", import.meta.url));
const modes = ["native", "em", "purge"];
const { rounds, maxTokens } = plan;
// Offline preflight never opens the credential file.
const originals = (preflight ? [resolve(configArg)] : [resolve(configArg), resolve(credentialsArg)]).map(file => ({ file, hash: hash(file) }));

if (!worker) {
  const root = mkdtempSync(join(tmpdir(), "dpe-work-comparison-"));
  const report = { hostVersion: json(join(hostRoot, "package.json")).version, emVersion: json(join(pluginRoot, "package.json")).version,
    purgeVersion: json(join(purgeRoot, "package.json")).version, provider, model,
    scope: plan.scope, suite: plan.suite, taskIds: plan.tasks.map(task => task.id), taskSha256: createHash('sha256').update(JSON.stringify(plan.tasks)).digest('hex'),
    sourceHashes: { hostPackage: hash(join(hostRoot, 'package.json')), emTemplate: hash(join(pluginRoot, 'scripts/lib/prompt-templates.mjs')), purgeEntry: hash(join(purgeRoot, 'lib/index.js')) },
    rounds, maxTokens, maxCalls: plan.maxCalls, maxOutputTokens: plan.maxOutputTokens, preflight,
    completed: false, modelCalls: 0, cases: [] };
  const reportFile = join(root, "report.json");
  try {
    // Match each task across modes and rotate order to reduce mode/time confounding.
    for (let round = 0; round < rounds; round++) for (const [index, task] of plan.tasks.entries()) for (let offset = 0; offset < modes.length; offset++) {
      const name = modes[(index + round + offset) % modes.length];
      const workerRoot = join(root, `${round}-${task.id}-${name}`), workerFile = join(workerRoot, "report.json");
      const code = await new Promise((resolveWorker, rejectWorker) => {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...args, "--worker", name, workerRoot, task.id], { stdio: "inherit", windowsHide: true });
        child.once("error", rejectWorker);
        child.once("exit", resolveWorker);
      });
      // Keep partial evidence even when a worker stops on a provider/host failure.
      if (existsSync(workerFile)) {
        const result = json(workerFile);
        report.modelCalls += result.networkCalls || 0;
        report.cases.push(...result.cases.map(entry => ({ ...entry, round: round + 1 })));
      }
      save(reportFile, report);
      if (code !== 0) throw new Error(`${name} worker exited ${code}; further calls stopped`);
      assert.ok(existsSync(workerFile), "Worker produced no report");
    }
    assert.equal(report.cases.length, plan.maxCalls);
    report.completed = !preflight;
    if (preflight) report.preflightPassed = report.cases.every(entry => entry.offlineBlocked && entry.networkCalls === 0);
  } catch (error) { report.error = error.message; process.exitCode = 1; }
  finally {
    report.originalFilesUnchanged = originals.every(item => hash(item.file) === item.hash);
    if (!report.originalFilesUnchanged) process.exitCode = 1;
    report.summary = summarizeWork(report.cases);
    report.paired = summarizePairs(report.cases);
    save(reportFile, report);
    console.log(JSON.stringify(report.summary));
    console.log("Evidence: " + root);
  }
} else {
  assert.equal(worker, "--worker"); assert.ok(modes.includes(mode));
  const home = resolve(resultRoot); mkdirSync(home, { recursive: true });
  process.env.DSH_HOME = home;
  process.env.DSH_PROMPT_EASYMANAGER_CATALOG = join(home, "prompts/catalog.json");
  const req = createRequire(join(hostRoot, "package.json"));
  const { parse } = req("yaml");
  const host = name => import(pathToFileURL(req.resolve("@deepseek-ai/" + name)).href);
  process.env.DSH_EM_PLUGINS_ROOT = dirname(dirname(dirname(req.resolve("@deepseek-ai/dsh-system-prompt"))));
  const rows = parse(readFileSync(configArg, "utf8"), { logLevel: "silent" });
  const connection = structuredClone(rows.find(row => /dsh-llm-pi-ai$/.test(row.name || ""))?.config?.providers?.[provider]);
  assert.ok(connection?.models?.some(item => item.id === model), "Select an already configured connection/model");
  assert.equal(connection.api, "openai-responses");
  const secret = preflight ? 'DPE_OFFLINE_SYNTHETIC_KEY' : parse(readFileSync(credentialsArg, "utf8"), { logLevel: "silent" }).refs?.[connection.apiKeyEnv];
  assert.ok(typeof secret === "string" && secret.length > 0);
  const { Context } = await host("cordis");
  const { createLaunchEnvironmentSnapshot } = await host("dsh-launch-environment");
  const ctx = new Context(); ctx.baseUrl = pathToFileURL(join(hostRoot, "package.json")).href;
  ctx.provide("launchEnvironment", createLaunchEnvironmentSnapshot([{ source: "process", values: { [connection.apiKeyEnv]: secret } }]));
  const report = { mode, cases: [], completed: false, networkCalls: 0 };
  const within = async (promise, ms = 90000) => {
    let timer;
    try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Comparison timeout")), ms); })]); }
    finally { clearTimeout(timer); }
  };
  let current;
  const fetchOriginal = globalThis.fetch, origin = new URL(connection.baseURL).origin;
  const wires = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    let wire;
    assert.equal(url.origin, origin, 'Unexpected network destination');
    assert.equal((init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase(), 'POST', 'Unexpected network method');
    {
      const body = init?.body ?? (input instanceof Request ? await input.clone().text() : undefined);
      assert.equal(typeof body, 'string', 'Expected JSON request body');
      const parsed = JSON.parse(body);
      assertWireBudget(parsed, { maxTokens, sent: wires.length, maxCalls: 1 });
      const safe = JSON.stringify(projectWireBody(parsed));
      wire = { case: current, inputChars: safe.length, sha256: createHash("sha256").update(safe).digest("hex"),
        outputLimit: parsed.max_output_tokens ?? parsed.max_tokens, tools: parsed.tools?.length || 0, networkSent: false };
      wires.push(wire);
      if (preflight) { wire.offlineBlocked = true; throw new Error('DPE_OFFLINE_PREFLIGHT: forwarding blocked before network'); }
    }
    wire.networkSent = true;
    report.networkCalls++;
    report.pendingRequest = { task: current, outputLimit: wire.outputLimit, tools: wire.tools };
    save(join(home, 'report.json'), report);
    const response = await fetchOriginal(input, init);
    if (wire) wire.status = response.status;
    return response;
  };
  try {
    for (const [name, config] of [["dsh-session-data-persisted", {}], ["dsh-session-projection", {}], ["dsh-session-store", {}], ["dsh-agent", {}],
      ["dsh-system-prompt", plan.suite === 'baseline' ? { includeHarnessIdentity: false, personaPrefix: "Help the user with the requested software task. Follow their requested output format. Do not claim actions you did not perform." } : {}],
      ["dsh-tools", {}], ["dsh-tool-registry-native", {}], ["dsh-llm", {}], ["dsh-agent-loop", { agents: [], maxParallelToolCalls: 1 }]]) {
      const mod = await host(name); await within(ctx.plugin(mod.default ?? mod, config).await(), 20000);
    }
    connection.timeoutMs = 60000; connection.streamIdleTimeoutMs = 30000; connection.retryPolicy = { mode: "normal", maxRetries: 0 };
    await within(ctx.plugin(await host("dsh-llm-pi-ai"), { providers: { [provider]: connection } }).await(), 20000);
    const info = await ctx.get("llm").resolveModelInfo(provider, model);
    const options = { provider, model, maxTokens };
    const efforts = info.reasoning?.efforts?.map(item => item.id) || [];
    if (efforts.length) options.reasoningEffort = ["off", "none", "minimal", "low"].find(value => efforts.includes(value)) ?? efforts[0];
    report.controls = options;
    let presetId;
    const routes = new Map();
    const request = async (path, body) => {
      const url = new URL("http://comparison/api/prompt-easymanager/" + path);
      const response = await routes.get(url.pathname)(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
      const value = await response.json(); assert.equal(response.status, 200, path + " failed"); return value;
    };
    if (mode === "em") {
      ctx.provide("connection", { fetch: { register: route => { routes.set(route.path, route.fetch); return () => routes.delete(route.path); } } });
      await within(ctx.plugin(await import(pathToFileURL(join(pluginRoot, "index.js")).href)).await(), 20000);
      const { enhancementTemplate } = await import(pathToFileURL(join(pluginRoot, "scripts/lib/prompt-templates.mjs")).href);
      const bundle = enhancementTemplate(false);
      for (const prompt of bundle.prompts) await request("edit", { action: "upsert", prompt });
      presetId = (await request("presets", { action: "save", name: "Comparison work", prompts: bundle.prompts.map(prompt => prompt.id), selection: { listed: [], excluded: [], known: [], sections: {} } })).id;
    } else if (mode === "purge") {
      const purge = await import(pathToFileURL(join(purgeRoot, "lib/index.js")).href);
      await within(ctx.plugin({ name: "comparison-purge-prompt-sections", inject: ["systemPrompt"], apply(scope) {
        purge.registerPromptSections(scope, { enabled: true, excludePresets: [], capabilityProtocol: true });
      } }).await(), 20000);
    }
    const { createUserMessage } = await host("dsh-llm");
    const task = plan.tasks.find(task => task.id === taskId);
    assert.ok(task, 'Unknown worker task');
    {
      current = task.id;
      const agent = await within(createFixtureAgent(ctx, `comparison-${mode}-${task.id}`, options, { cwd: home }), 20000);
      await new Promise(setImmediate); await new Promise(setImmediate);
      agent.ctx.tools.restrict({ allow: [] });
      if (presetId) await request("presets?session=" + agent.id, { action: "apply", id: presetId, target: "session" });
      const assembly = await ctx.get("systemPrompt").assemble({ agent, scope: agent, session: agent.session });
      const sections = assembly.sections.filter(section => section.text?.trim() && !section.retire);
      const owned = sections.filter(section => mode === "em" ? section.name.startsWith("em:") : mode === "purge" ? section.name.startsWith("dsh-purge") : false);
      assert.equal(owned.length > 0, mode !== "native", "Comparison requires actual nonempty plugin sections");
      const started = Date.now(), previous = wires.length;
      agent.followup(createUserMessage({ content: [{ type: "text", text: task.prompt }], source: { kind: "human" } }));
      await within(agent.whenIdle());
      const response = (agent.session.deriveMessages().filter(message => message.role === "assistant").at(-1)?.content || []).filter(block => block.type === "text").map(block => block.text).join("");
      const calls = wires.slice(previous);
      assert.equal(calls.length, 1, "Stop on unexpected extra calls");
      const events = agent.session.snapshotEvents();
      const ended = events.filter(event => event.type === "turn/end").at(-1)?.data;
      const message = events.filter(event => event.type === "assistant/message").at(-1)?.data;
      const usage = Object.fromEntries(Object.entries(message?.usage || {}).filter(([, value]) => typeof value === "number"));
      const item = { mode, task: task.id, response, elapsedMs: Date.now() - started, inputChars: calls[0].inputChars, wireSha256: calls[0].sha256,
        httpStatus: calls[0].status ?? null,
        termination: preflight ? 'offline-blocked' : ended?.reason?.kind || "unknown", usage,
        offlineBlocked: calls[0].offlineBlocked === true, networkCalls: calls.filter(call => call.networkSent).length,
        networkControls: { outputLimit: calls[0].outputLimit, tools: calls[0].tools, retries: 0 },
        sections: sections.map(section => ({ name: section.name, chars: section.text.length, sha256: createHash('sha256').update(section.text).digest('hex') })) };
      item.outcome = workOutcome(item);
      item.grade = item.outcome === "answered" ? gradeWork(task, response) : null;
      report.cases.push(item); save(join(home, "report.json"), report);
      console.log(JSON.stringify({ mode, task: task.id, grade: item.grade, outcome: item.outcome, termination: item.termination, elapsedMs: item.elapsedMs, inputChars: item.inputChars }));
      if (!preflight) {
        assert.equal(calls[0].status, 200, "Stop on provider HTTP failure");
        assert.ok(!["error", "aborted"].includes(item.termination), "Stop on host error or cancellation");
      }
    }
    report.completed = !preflight;
    if (preflight) report.preflightPassed = report.cases.every(entry => entry.offlineBlocked && entry.networkCalls === 0);
  } catch (error) { report.error = String(error?.message ?? error).split(secret).join("[redacted]"); process.exitCode = 1; console.error(report.error); }
  finally { globalThis.fetch = fetchOriginal; await ctx.fiber.dispose(); report.originalFilesUnchanged = originals.every(item => hash(item.file) === item.hash); save(join(home, "report.json"), report); }
}

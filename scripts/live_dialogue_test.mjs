// Opt-in network acceptance. All plugin state is temporary; credentials stay in memory.
import assert from "node:assert/strict";
import { createFixtureAgent } from "./dsh_runtime_helpers.mjs";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { inspectDelivery, projectWireBody } from "./lib/live-dialogue-evidence.mjs";

if (process.argv[2] === "--verify-evidence" && process.argv.length === 4) {
  const directory = resolve(process.argv[3]);
  const read = name => JSON.parse(readFileSync(join(directory, name), "utf8"));
  const report = read("report.json"), envelopes = read("model-requests.json"), wires = read("provider-payloads.json");
  const updateMode = report.modelMetadata.systemPromptUpdate === "in-history" ? "in-history" : "reminder";
  const review = [];
  for (const entry of report.cases) {
    const request = envelopes.filter(item => item.case === entry.label), payload = wires.filter(item => item.case === entry.label);
    const delivery = inspectDelivery({ envelope: request[0], wire: payload[0], active: entry.sections, updateMode });
    review.push({ label: entry.label, ...delivery, wireRequests: payload.length, status: payload[0]?.status,
      requestPassed: request.length === 1 && payload.length === 1 && payload[0].status === 200 && delivery.stateMatches && delivery.noticesValid && delivery.wireCarriesInstructions });
  }
  const otherChecks = report.checks.filter(check => !check.label.endsWith(": actual provider payload matches active instructions"));
  const result = { updateMode, cases: review, transportPassed: report.completed && report.cases.length === (report.plannedCases ?? 14) && review.every(item => item.requestPassed) && otherChecks.every(check => check.passed),
    behaviorPassed: report.behaviorPassed, behaviorMatches: report.cases.filter(entry => entry.modelMatches).length };
  writeFileSync(join(directory, "delivery-review.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result));
  process.exit(result.transportPassed && result.behaviorPassed ? 0 : 1);
}

const quick = process.argv.includes("--quick");
const preflight = process.env.DPE_LIVE_PREFLIGHT === "1";
const quickCalls = Number(process.env.DPE_LIVE_MAX_CALLS ?? 6);
if (quick) assert.ok([5, 6].includes(quickCalls), "Quick acceptance permits five or six calls only");
const cliArgs = process.argv.slice(2).filter(arg => arg !== "--quick");
if (cliArgs[0] !== "--allow-model-requests" || cliArgs.length !== 7) {
  console.error("Usage: node scripts/live_dialogue_test.mjs [--quick] --allow-model-requests <official-host> <plugin-package> <profile-patch.yml> <credentials.yaml> <provider> <model>");
  process.exit(2);
}
const [hostArg, pluginArg, configArg, credentialsArg, provider, model] = cliArgs.slice(1);
const hostRoot = resolve(hostArg), pluginRoot = resolve(pluginArg);
const requireHost = createRequire(join(hostRoot, "package.json"));
const { parse } = requireHost("yaml");
const host = name => import(pathToFileURL(requireHost.resolve("@deepseek-ai/" + name)).href);
const readJson = file => JSON.parse(readFileSync(file, "utf8"));
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const before = [resolve(configArg), resolve(credentialsArg)].map(path => ({ path, hash: hash(path) }));
const rows = parse(readFileSync(configArg, "utf8"), { logLevel: "silent" });
const profiles = rows.find(row => /dsh-llm-pi-ai$/.test(row.name || ""))?.config?.providers;
assert.ok(profiles?.[provider], "The selected provider must already exist in this Profile");
const profile = structuredClone(profiles[provider]);
assert.equal(profile.api, "openai-responses", "Live wire assertions currently target configured openai-responses connections");
assert.ok(profile.models?.some(entry => entry.id === model), "The selected model must already be configured");
const credentials = parse(readFileSync(credentialsArg, "utf8"), { logLevel: "silent" });
const secret = credentials.refs?.[profile.apiKeyEnv];
assert.ok(typeof secret === "string" && secret.length > 0, "Configured credential reference must resolve");
const home = mkdtempSync(join(tmpdir(), "dpe-live-dialogue-"));
const safe = error => String(error?.message ?? error).split(secret).join("[redacted]");
const report = {
  hostVersion: readJson(join(hostRoot, "package.json")).version,
  pluginVersion: readJson(join(pluginRoot, "package.json")).version,
  provider, model, completed: false, home, cases: [], checks: [], plannedCases: quick ? quickCalls : 14,
  scope: quick ? "Five or six benign calls: fresh session, existing-session switch, withdrawal and global disable; isolated data, no tools or automatic retries." : "Full fourteen-call dialogue acceptance",
};
const record = (passed, label) => report.checks.push({ passed: Boolean(passed), label });
const save = () => writeFileSync(join(home, "report.json"), JSON.stringify(report, null, 2) + "\n");
const requestBodies = [], wireBodies = [];
const fetchOriginal = globalThis.fetch;
let currentCase;
const endpoint = new URL(profile.baseURL);
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  let observed;
  if (url.origin === endpoint.origin && method.toUpperCase() === "POST") {
    const body = init?.body ?? (input instanceof Request ? await input.clone().text() : undefined);
    if (typeof body === "string") {
      const raw = JSON.parse(body);
      report.networkPreflight = { outputLimit: raw.max_output_tokens ?? raw.max_tokens ?? null, tools: raw.tools?.length ?? 0, toolNames: raw.tools?.map(tool => tool.name ?? tool.type), inputChars: body.length };
      if (quick) {
        try {
          assert.ok(wireBodies.length < quickCalls, "Network call budget exhausted");
          assert.equal(raw.max_output_tokens ?? raw.max_tokens, 256, "Enforce the output budget before sending");
          assert.ok(!raw.tools?.length, "Quick acceptance does not permit tools");
          assert.ok(body.length <= 80000, "Stop unexpectedly large input before sending");
        } catch (error) { report.networkPreflight.error = safe(error); throw error; }
      }
      observed = { case: currentCase, path: url.pathname, bodySha256: createHash("sha256").update(body).digest("hex"), body: projectWireBody(raw) };
      wireBodies.push(observed);
    }
  }
  if (preflight) throw new Error("Offline preflight: HTTP forwarding disabled");
  const response = await fetchOriginal(input, init);
  if (observed) observed.status = response.status;
  return response;
};
process.env.DSH_HOME = home;
process.env.DSH_PROMPT_EASYMANAGER_CATALOG = join(home, "prompts/catalog.json");
process.env.DSH_EM_PLUGINS_ROOT = dirname(dirname(dirname(requireHost.resolve("@deepseek-ai/dsh-system-prompt"))));
// Expose only the selected reference through the launcher's normal resolution seam.
const { createLaunchEnvironmentSnapshot } = await host("dsh-launch-environment");
const { Context } = await host("cordis");
const ctx = new Context();
ctx.baseUrl = pathToFileURL(join(hostRoot, "package.json")).href;
ctx.provide("launchEnvironment", createLaunchEnvironmentSnapshot([{ source: "process", values: { [profile.apiKeyEnv]: secret } }]));
const settle = async () => { await new Promise(setImmediate); await new Promise(setImmediate); };
const within = async (promise, ms = 90000) => {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Live dialogue timeout")), ms); })]); }
  finally { clearTimeout(timer); }
};
const markers = {
  native: "DPE_LIVE_NATIVE_7Q2", rewrite: "DPE_LIVE_REWRITE_7Q2",
  personalA: "DPE_LIVE_PERSONAL_A_7Q2", personalB: "DPE_LIVE_PERSONAL_B_7Q2",
  headA: "DPE_LIVE_HEAD_A_7Q2", headB: "DPE_LIVE_HEAD_B_7Q2",
  tailA: "DPE_LIVE_TAIL_A_7Q2", tailB: "DPE_LIVE_TAIL_B_7Q2", unused: "DPE_LIVE_UNUSED_7Q2",
};
const persona = (base, marker) => `${marker}\nSynthetic acceptance task: respond to each user message with compact JSON containing exactly base, personal, head, tail. Defaults are base=${base}, personal=NONE, head=NONE, tail=NONE. Other currently active system sections can assign individual fields. When a section is removed, restore its fields to their defaults. Do not echo section markers. No tools are needed.`;
const native = persona("NATIVE", markers.native), rewrite = persona("REWRITE", markers.rewrite);
const expected = (kind, rewritten = false) => ({ base: rewritten ? "REWRITE" : "NATIVE", personal: kind ?? "NONE", head: kind ?? "NONE", tail: kind ?? "NONE" });
try {
  for (const [name, config] of [
    ["dsh-session-data-persisted", {}], ["dsh-session-projection", {}], ["dsh-session-store", {}],
    ["dsh-agent", {}], ["dsh-system-prompt", { includeHarnessIdentity: false, personaPrefix: native }],
    ["dsh-tools", {}], ["dsh-tool-registry-native", {}], ["dsh-llm", {}],
    ["dsh-agent-loop", { agents: [], maxParallelToolCalls: 1 }],
  ]) {
    const mod = await host(name);
    await within(ctx.plugin(mod.default ?? mod, config).await(), 20000);
  }
  profile.timeoutMs = 60000;
  profile.streamIdleTimeoutMs = 30000;
  profile.retryPolicy = { mode: "normal", maxRetries: 0 };
  await within(ctx.plugin(await host("dsh-llm-pi-ai"), { providers: { [provider]: profile } }).await(), 20000);
  const resolved = await ctx.get("llm").resolveModelInfo(provider, model);
  const updateMode = resolved.systemPromptUpdate === "in-history" ? "in-history" : "reminder";
  report.modelMetadata = { systemPromptUpdate: updateMode, reasoning: resolved.reasoning };
  ctx.on("llm/stream", function (options, next) {
    const messages = options.messages.map(message => ({ role: message.role,
      content: message.content.filter(block => block.type === "text").map(block => ({ type: "text", text: block.text })),
      ...(message.source?.kind === "system-prompt" ? { source: structuredClone(message.source) } : {}),
    }));
    requestBodies.push({ case: currentCase, sessionId: options.sessionId, model: options.model, messages, system: options.system });
    return next();
  });
  const routes = new Map();
  ctx.provide("connection", { fetch: { register: route => { routes.set(route.path, route.fetch); return () => routes.delete(route.path); } } });
  await within(ctx.plugin(await import(pathToFileURL(join(pluginRoot, "index.js")).href)).await(), 20000);
  const request = async (path, body) => {
    const url = new URL("http://live-acceptance/api/prompt-easymanager/" + path);
    const response = await routes.get(url.pathname)(new Request(url, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    const result = await response.json();
    assert.equal(response.status, 200, `${path}: ${result.error || "request failed"}`);
    return result;
  };
  const options = { provider, model, maxTokens: quick ? 256 : 1024 };
  const efforts = resolved.reasoning?.efforts?.map(effort => effort.id);
  if (efforts?.length) options.reasoningEffort = ["off", "none", "minimal", "low"].find(value => efforts.includes(value)) ?? efforts[0];
  report.callControls = { maxTokens: options.maxTokens, reasoningEffort: options.reasoningEffort };
  const agents = {};
  for (const id of ["A", "B"]) agents[id] = await within(createFixtureAgent(ctx, "dpe-live-" + id.toLowerCase(), options, { cwd: home }), 20000);
  // EM registers prompt_manager; hide tools in these test agents using the
  // host's scope API, before assembly captures and freezes their headers.
  if (quick) for (const agent of Object.values(agents)) agent.ctx.tools.restrict({ allow: [] });
  await settle();
  const { createUserMessage } = await host("dsh-llm");
  const selection = listed => ({ listed, excluded: [], known: ["deployment:persona-prefix"], sections: {} });
  for (const kind of ["A", "B"]) {
    for (const field of ["personal", "head", "tail"]) {
      const prompt = { id: `live-${field}-${kind.toLowerCase()}`, name: `${kind} ${field}`, mode: "append", order: 950,
        text: `${markers[field + kind]}\nFor the acceptance JSON, set the ${field} field to ${kind}.`, ...(field === "personal" ? {} : { position: field }) };
      await request("edit", { action: "upsert", prompt });
    }
  }
  await request("edit", { action: "upsert", prompt: { id: "live-unused", name: "Unapplied", mode: "append", order: 950, text: markers.unused } });
  await request("sections?session=" + agents.A.id, { action: "replace", name: "deployment:persona-prefix", text: rewrite });
  const presets = {};
  for (const kind of ["A", "B"]) presets[kind] = (await request("presets", { action: "save", name: "Live acceptance " + kind,
    prompts: ["personal", "head", "tail"].map(field => `live-${field}-${kind.toLowerCase()}`), selection: selection(kind === "A" ? ["deployment:persona-prefix"] : []) })).id;

  const run = async (id, label, kind, rewritten = false) => {
    currentCase = label;
    const agent = agents[id], wanted = expected(kind, rewritten);
    await settle();
    const assembly = await ctx.get("systemPrompt").assemble({ agent, scope: agent, session: agent.session });
    const active = assembly.sections.filter(section => section.text && !section.retire);
    const joined = active.map(section => section.text).join("\n");
    const must = [rewritten ? markers.rewrite : markers.native, ...(kind ? [markers["personal" + kind], markers["head" + kind], markers["tail" + kind]] : [])];
    const forbidden = Object.values(markers).filter(marker => !must.includes(marker));
    const assembled = must.every(marker => joined.includes(marker)) && forbidden.every(marker => !joined.includes(marker));
    record(assembled, label + ": effective sections match scope");
    if (kind) record(active[0].name === "em:head" && active.at(-1).name === "em:tail", label + ": final head/tail order");
    record(new Set(active.map(section => section.name)).size === active.length, label + ": no duplicate sources");
    const previous = agent.session.deriveMessages().filter(message => message.role === "assistant").length;
    agent.followup(createUserMessage({ content: [{ type: "text", text: "Return the four current acceptance fields as compact JSON, following the currently applicable system sections." }], source: { kind: "human" } }));
    await within(agent.whenIdle());
    const envelope = requestBodies.filter(item => item.case === label);
    const wires = wireBodies.filter(item => item.case === label);
    const assistants = agent.session.deriveMessages().filter(message => message.role === "assistant");
    const response = assistants.length > previous ? (assistants.at(-1).content || []).filter(block => block.type === "text").map(block => block.text).join("") : "";
    const wireText = JSON.stringify(wires.at(-1)?.body ?? {});
    const delivery = envelope[0] && inspectDelivery({ envelope: envelope[0], wire: wires[0], active, updateMode });
    const wireMatches = wires.length === 1 && wires[0].status === 200 && delivery?.stateMatches && delivery?.noticesValid && delivery?.wireCarriesInstructions;
    record(wireMatches, label + ": actual provider payload matches active instructions");
    record(envelope.length === 1 && envelope[0].sessionId === agent.id, label + ": exactly one model request for the expected session");
    // Session B has never used A: even historical wire payloads must stay isolated.
    if (id === "B") record(![markers.rewrite, markers.personalA, markers.headA, markers.tailA].some(marker => wireText.includes(marker)), label + ": no A instructions reach B");
    let actual;
    try { actual = JSON.parse(response.replace(/^```(?:json)?\s*|\s*```$/g, "").trim()); } catch { /* Preserve the visible response for review. */ }
    const modelMatches = actual && Object.keys(actual).length === 4 && Object.entries(wanted).every(([key, value]) => actual[key] === value);
    const usage = agent.session.snapshotEvents().filter(event => event.type === "assistant/message").at(-1)?.data?.usage;
    const end = agent.session.snapshotEvents().filter(event => event.type === "turn/end").at(-1)?.data;
    const result = { label, session: id, expected: wanted, actual: actual ?? response, assembled, wireMatches: Boolean(wireMatches), delivery, modelMatches: Boolean(modelMatches), wireRequests: wires.length,
      usage: Object.fromEntries(Object.entries(usage ?? {}).filter(([, value]) => typeof value === "number")),
      ...(response ? {} : { failure: safe(JSON.stringify(end?.error ?? end?.reason ?? end ?? {})) }),
      sections: active.map(({ name, text }) => ({ name, text })), status: agent.status };
    report.cases.push(result);
    save();
    writeFileSync(join(home, "model-requests.json"), JSON.stringify(requestBodies, null, 2));
    writeFileSync(join(home, "provider-payloads.json"), JSON.stringify(wireBodies, null, 2));
    console.log(`${label}: request=${wireMatches ? "PASS" : "FAIL"} response=${modelMatches ? "PASS" : "FAIL"} ${response}`);
    assert.ok(wires.length > 0 && wires.every(item => item.status === 200) && response, "Provider call did not complete successfully; stop further paid calls");
  };
  const apply = (id, kind) => request("presets?session=" + agents[id].id, { action: "apply", id: presets[kind], target: "session" });
  if (quick) {
    await apply("A", "A"); await run("A", "01-new-session-A", "A", true);
    if (quickCalls === 6) await run("B", "02-new-session-native", null);
    await apply("A", "B"); await run("A", "03-existing-switch-to-B", "B");
    await request("assign", { sessionId: agents.A.id, presetId: null }); await run("A", "04-withdraw-preset", null);
    await request("global", { enabled: true, presetId: presets.A });
    await request("assign", { sessionId: agents.A.id, follow: true }); await run("A", "05-follow-global", "A", true);
    await request("global", { enabled: false }); await run("A", "06-global-off", null);
  } else {
  await run("A", "01-saved-not-applied", null);
  await apply("A", "A"); await run("A", "02-apply-A", "A", true);
  await apply("B", "B"); await run("B", "03-apply-B", "B");
  await run("A", "04-A-next-turn", "A", true);
  await apply("A", "B"); await run("A", "05-switch-A-to-B", "B");
  await run("B", "06-B-after-A-switch", "B");
  await request("assign", { sessionId: agents.A.id, presetId: null }); await run("A", "07-A-native", null);
  await run("B", "08-B-after-A-native", "B");
  await request("global", { enabled: true, presetId: presets.A });
  await request("assign", { sessionId: agents.A.id, follow: true }); await run("A", "09-A-follow-global", "A", true);
  await request("global", { enabled: false }); await run("A", "10-global-off", null);
  await run("B", "11-B-after-global-off", "B");
  await request("global", { enabled: true }); await run("A", "12-global-on", "A", true);
  await request("sections?session=" + agents.A.id, { action: "delete", name: "deployment:persona-prefix" });
  await run("A", "13-delete-rewrite", "A");
  await run("B", "14-B-after-rewrite-delete", "B");
  }
  report.completed = true;
} catch (error) {
  report.error = safe(error);
  console.error(report.error);
} finally {
  globalThis.fetch = fetchOriginal;
  await ctx.fiber.dispose();
  for (const entry of before) record(hash(entry.path) === entry.hash, "Original configuration/credential file unchanged");
  report.requestChecksPassed = report.checks.every(check => check.passed);
  report.behaviorPassed = report.cases.length === report.plannedCases && report.cases.every(item => item.modelMatches);
  report.passed = report.completed && report.requestChecksPassed && report.behaviorPassed;
  save();
  console.log(JSON.stringify({ completed: report.completed, cases: report.cases.length, requestChecks: report.checks.length, requestChecksPassed: report.requestChecksPassed, behaviorPassed: report.behaviorPassed, evidence: home }));
  if (!report.passed) process.exitCode = 1;
}

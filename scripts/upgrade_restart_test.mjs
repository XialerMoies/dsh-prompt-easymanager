// Opt-in acceptance using two extracted release packages and official host installations.
// Each phase is a fresh process sharing only disposable user data; no model is called.
import assert from "node:assert/strict";
import { createFixtureAgent } from "./dsh_runtime_helpers.mjs";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const self = fileURLToPath(import.meta.url);
const json = path => JSON.parse(readFileSync(path, "utf8"));
const digest = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const sessions = ["upgrade-assigned", "upgrade-native", "upgrade-follow"];
const persona = "deployment:persona-prefix";
const original = "Upgrade fixture original persona.";
const rewrite = "Upgrade fixture saved rewrite.";
const prompts = [
  { id: "upgrade-personal", name: "升级个人正文", mode: "append", order: 950, category: "domain", text: "Upgrade personal body.\n第二行。" },
  { id: "upgrade-unused", name: "未应用的正文", mode: "append", order: 1000, category: "output", text: "Unused body remains in library." },
];
const offSettings = { guard: { retryMax: 0 }, approvalGrant: false, toolText: false, contextPolicy: false, exemptSessions: ["upgrade-native"] };

if (process.argv[2] !== "--worker") {
  const [oldPackage, newPackage, oldHost, newHost] = process.argv.slice(2).map(p => resolve(p));
  assert.ok(oldPackage && newPackage && oldHost && newHost,
    "Usage: node scripts/upgrade_restart_test.mjs <old-package-dir> <new-package-dir> <old-dsh-dir> <new-dsh-dir>");
  for (const path of [oldPackage, newPackage, oldHost, newHost]) json(join(path, "package.json"));
  const home = mkdtempSync(join(tmpdir(), "dpe-upgrade-restart-"));
  const phases = [
    ["seed", oldPackage, oldHost], ["upgrade", newPackage, newHost],
    ["restart", newPackage, newHost], ["disable", newPackage, newHost], ["restart-disabled", newPackage, newHost],
  ];
  for (const [phase, packageRoot, hostRoot] of phases) {
    execFileSync(process.execPath, [self, "--worker", phase, packageRoot, hostRoot, home], {
      stdio: "inherit", timeout: 60000,
      env: { ...process.env, DSH_HOME: home, DSH_PROMPT_EASYMANAGER_CATALOG: join(home, "prompts/catalog.json") },
    });
  }
  const reports = phases.map(([phase]) => json(join(home, phase + ".json")));
  assert.equal(new Set(reports.map(r => r.pid)).size, phases.length, "Every phase used a distinct process");
  writeFileSync(join(home, "report.json"), JSON.stringify({ completed: true, home, reports }, null, 2));
  console.log(`Upgrade/restart: ${reports.reduce((sum, r) => sum + r.assertions, 0)} assertions passed in ${reports.length} processes. Evidence: ${home}`);
} else {
  const [phase, pluginRoot, hostRoot, home] = process.argv.slice(3);
  process.env.DSH_HOME = home;
  process.env.DSH_PROMPT_EASYMANAGER_CATALOG = join(home, "prompts/catalog.json");
  const requireHost = createRequire(join(hostRoot, "package.json"));
  const host = name => import(pathToFileURL(requireHost.resolve("@deepseek-ai/" + name)).href);
  const pluginsRoot = dirname(dirname(dirname(requireHost.resolve("@deepseek-ai/dsh-system-prompt"))));
  process.env.DSH_EM_PLUGINS_ROOT = pluginsRoot;
  const { Context } = await host("cordis");
  const { default: SystemPrompt } = await host("dsh-system-prompt");
  const modern = typeof SystemPrompt.prototype.systemUpdates === "function";
  const ctx = new Context();
  ctx.baseUrl = pathToFileURL(join(hostRoot, "package.json")).href;
  let assertions = 0;
  const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); assertions++; };
  const settle = async () => { await new Promise(setImmediate); await new Promise(setImmediate); };
  const statePath = join(home, "dsh-prompt-easymanager-state.json");
  const bodies = () => Object.fromEntries(readdirSync(join(home, "prompts")).sort().map(name => [name, digest(join(home, "prompts", name))]));
  try {
    if (phase === "seed") {
      mkdirSync(join(home, "prompts"));
      writeFileSync(join(home, "prompts/catalog.json"), '{"version":1,"prompts":[]}');
    }
    const components = modern ? ["dsh-session-data-persisted", "dsh-session-projection", "dsh-session-store"] : ["dsh-session-projection", "dsh-session"];
    for (const name of [...components, "dsh-agent", "dsh-system-prompt", "dsh-tools", ...(modern ? ["dsh-tool-registry-native"] : []), "dsh-llm", "dsh-agent-loop"]) {
      const mod = await host(name);
      const config = name === "dsh-system-prompt" ? { includeHarnessIdentity: true, personaPrefix: original }
        : name === "dsh-agent-loop" ? { agents: [], maxParallelToolCalls: 1 } : {};
      await ctx.plugin(mod.default ?? mod, config).await();
    }
    const { LlmAdapter } = await host("dsh-llm");
    class NoModel extends LlmAdapter { async *stream() { throw new Error("Upgrade acceptance must never send model requests"); } }
    ctx.get("llm").registerAdapter(["upgrade-fixture"], new NoModel());
    const routes = new Map();
    ctx.provide("connection", { fetch: { register: route => { routes.set(route.path, route.fetch); return () => routes.delete(route.path); } } });
    await ctx.plugin(await import(pathToFileURL(join(pluginRoot, "index.js")).href)).await();
    const agents = [];
    for (const id of sessions) agents.push(await createFixtureAgent(ctx, id, { provider: "upgrade-fixture", model: "fixture" }, { cwd: home }));
    await settle();
    const request = async (path, body) => {
      const url = new URL("http://fixture/api/prompt-easymanager/" + path);
      const handler = routes.get(url.pathname);
      assert.ok(handler, `Missing route: ${path}`);
      const response = await handler(new Request(url, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
      const result = await response.json();
      eq(response.status, 200, `${phase}: ${path}: ${JSON.stringify(result.error || "")}`);
      return result;
    };
    if (phase === "seed") {
      for (const prompt of prompts) await request("edit", { action: "upsert", prompt });
      await request("sections?session=" + sessions[0], { action: "replace", name: persona, text: rewrite });
      const selection = { listed: [persona], excluded: ["harness:identity"], known: [persona, "harness:identity"], sections: {} };
      const global = await request("presets", { action: "save", name: "升级测试全局", prompts: [prompts[0].id], selection });
      const assigned = await request("presets", { action: "save", name: "升级测试会话", prompts: [prompts[0].id], selection });
      await request("presets", { action: "save", name: "仅保存未应用", prompts: [prompts[1].id] });
      await request("presets", { action: "apply", id: global.id, target: "global" });
      await request("presets?session=" + sessions[0], { action: "apply", id: assigned.id, target: "session" });
      await request("assign", { sessionId: sessions[1], presetId: null });
      // 0.4.0 has no capability settings route; these disabled future settings are inert data.
      const saved = json(statePath);
      saved.capabilities = offSettings;
      writeFileSync(statePath, JSON.stringify(saved, null, 2));
      writeFileSync(join(home, "baseline.json"), JSON.stringify({ state: saved, bodies: bodies() }, null, 2));
    }
    const baseline = json(join(home, "baseline.json"));
    let saved = await request("state");
    eq(saved.global, baseline.state.global, "Global application survives upgrade and restart");
    eq(saved.assignments, baseline.state.assignments, "Session assignment and explicit native survive");
    eq(Object.keys(saved.presets).sort(), Object.keys(baseline.state.presets).sort(), "Preset ids survive");
    for (const [id, preset] of Object.entries(baseline.state.presets)) {
      for (const key of ["name", "prompts", "selection", "note", "createdAt"]) eq(saved.presets[id][key], preset[key], `Saved preset field preserved: ${key}`);
    }
    eq(bodies(), baseline.bodies, "Catalog and every prompt body remain byte-identical");
    const disk = json(statePath);
    eq(disk.sectionOverrides, baseline.state.sectionOverrides, "Rewrite text and provenance remain intact");
    eq(disk.capabilities, offSettings, "Disabled capability data does not re-enable itself");
    if (phase !== "seed") {
      const capabilities = await request("capabilities");
      eq(capabilities.capabilities, offSettings, "Disabled settings are read from disk");
      await request("capabilities", offSettings);
      // Exercise a new-version write without changing preset references or application.
      const id = baseline.state.global.presetId;
      await request("presets", { action: "update", id, name: saved.presets[id].name, prompts: saved.presets[id].prompts, selection: saved.presets[id].selection });
    }
    if (phase === "disable") {
      await request("global", { enabled: false });
      await request("assign", { sessionId: sessions[0], presetId: null });
      const next = json(statePath);
      baseline.state.global = next.global;
      baseline.state.assignments = next.assignments;
      writeFileSync(join(home, "baseline.json"), JSON.stringify(baseline, null, 2));
    }
    await settle();
    saved = await request("state");
    eq(saved.global, baseline.state.global, "Saving does not silently re-apply the preset");
    eq(saved.assignments, baseline.state.assignments, "Saving does not change session application");
    for (let i = 0; i < agents.length; i++) {
      const agent = agents[i];
      const assembled = await ctx.get("systemPrompt").assemble({ agent, scope: agent, session: agent.session });
      const active = i === 0 ? Boolean(saved.assignments[sessions[i]]) : i === 1 ? false : saved.global.enabled;
      if (process.env.DPE_UPGRADE_DEBUG) console.log(JSON.stringify({ phase, session: sessions[i], active, sections: assembled.sections.map(s => ({ name: s.name, text: s.text?.slice(0, 160) })) }));
      eq(assembled.sections.some(s => s.name === "prompt-manager:upgrade-personal" && s.text === prompts[0].text), active, "Personal prompt respects saved scope after process restart");
      eq(assembled.sections.find(s => s.name === persona)?.text, active ? rewrite : original, "Rewrite respects selected tags and scope");
      eq(assembled.sections.some(s => s.name === "harness:identity" && s.text), !active, "Excluded native section respects scope");
      eq(assembled.sections.some(s => s.text === prompts[1].text), false, "Saved unused prompt is never injected");
    }
    eq(bodies(), baseline.bodies, "Saving with the new version does not rewrite old bodies");
    writeFileSync(join(home, phase + ".json"), JSON.stringify({ phase, pid: process.pid, pluginVersion: json(join(pluginRoot, "package.json")).version, hostVersion: json(join(hostRoot, "package.json")).version, assertions, passed: true }, null, 2));
    console.log(`${phase}: ${assertions} assertions passed`);
  } finally { await ctx.fiber.dispose(); }
}

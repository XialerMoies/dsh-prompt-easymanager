// Source/API audit, not runtime acceptance. No DSH installation or user Profile access.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { registryManifest, packageSources, REGISTRY } from "./lib/registry-source.mjs";

const versions = JSON.parse(readFileSync(new URL("dsh-rc-versions.json", import.meta.url), "utf8"));
const modules = ["system-prompt", "agent", "agent-loop", "persona", "llm", "plugin-manager", "agent-preset-registry"];
const records = [];
let cursor = 0;
const jobs = versions.flatMap(version => modules.map(name => ({ version, name })));
await Promise.all(Array.from({ length: 4 }, async () => {
  while (cursor < jobs.length) {
    const { version, name } = jobs[cursor++];
    try {
      const manifest = await registryManifest("@deepseek-ai/dsh-" + name, version);
      const contents = await packageSources(manifest);
      records.push({ version, name, integrity: manifest.dist.integrity, ...contents });
    } catch (error) { records.push({ version, name, error: String(error.message) }); }
  }
}));

const checks = {
  "system-prompt": { section: /\bsection\s*\(/, assemble: /\bassemble\s*\(/, layers: /\blayers\b/, assembleHook: /system-prompt\/assemble/, literalText: /\binterpolate\??:/ },
  agent: { registry: /\b(?:roots|list)\s*\(/ },
  "agent-loop": { create: /\bcreate\s*\(/ },
  persona: { prefix: /\bprefix\b/ },
  llm: { modelMetadata: /\bresolveModelInfo\s*\(/ },
  "plugin-manager": { list: /\blistPlugins\s*\(/, enable: /\bsetPluginEnabled\s*\(/ },
  "agent-preset-registry": { service: /agentPresets/ },
};
const rows = versions.map(version => {
  const packages = modules.map(name => {
    const record = records.find(row => row.version === version && row.name === name);
    if (record.error) return { name, error: record.error };
    const combined = record.source + "\n" + record.types;
    const contract = Object.fromEntries(Object.entries(checks[name]).map(([key, pattern]) => [key, pattern.test(combined)]));
    const { source, types, ...evidence } = record;
    return { ...evidence, contract, incremental: name === "system-prompt" ? /\b(?:refreshContext|systemUpdates)\s*\(/.test(combined) : undefined };
  });
  const missing = packages.flatMap(row => row.error ? [`${row.name}: ${row.error}`] : Object.entries(row.contract).filter(([, ok]) => !ok).map(([key]) => row.name + ":" + key));
  console.log(`${version}: ${missing.length ? "REVIEW " + missing.join(", ") : "source contracts matched"} (runtime not tested)`);
  return { version, status: missing.length ? "review-required" : "source-contracts-matched", runtime: "not-run", missing, packages };
});
const report = { generatedAt: new Date().toISOString(), registry: REGISTRY,
  scope: "Official source symbols and hashes only; not functional, browser, model or full dependency compatibility evidence.", rows };
const output = process.argv[2];
if (output) writeFileSync(resolve(output), JSON.stringify(report, null, 2) + "\n");
if (rows.some(row => row.missing.length)) process.exitCode = 1;

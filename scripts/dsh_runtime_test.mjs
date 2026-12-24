// Keep the old integration contract under test without mixing dependency generations.
import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const root = resolve(process.argv[2] || process.env.DSH_TEST_HOST || "D:/Node/node_global/node_modules/@deepseek-ai/dsh");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
if (pkg.name !== "@deepseek-ai/dsh") throw new Error("请传入 DSH 安装目录");
const requireHost = createRequire(join(root, "package.json"));
const { default: SystemPrompt } = await import(pathToFileURL(requireHost.resolve("@deepseek-ai/dsh-system-prompt")).href);
await import(process.env.DSH_TEST_SCOPE === "core" ? "./dsh_runtime_core.mjs"
  : typeof SystemPrompt?.prototype?.systemUpdates === "function" ? "./dsh_runtime_modern.mjs" : "./dsh_runtime_legacy.mjs");

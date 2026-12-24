import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { syntaxFiles } from "./lib/source-files.mjs";
const fixture = mkdtempSync(join(tmpdir(), "em-syntax-"));
try {
  const nested = join("scripts", "new-directory", "nested");
  mkdirSync(join(fixture, nested), { recursive: true });
  for (const name of ["entry.js", "entry.mjs", "entry.cjs", "ignored.txt"]) writeFileSync(join(fixture, nested, name), "");
  writeFileSync(join(fixture, "new-entry.js"), "");
  assert.deepEqual(syntaxFiles(fixture).sort(), ["new-entry.js", ...["entry.cjs", "entry.js", "entry.mjs"].map((n) => join(nested, n))].sort());
  const actual = syntaxFiles(fileURLToPath(new URL("../", import.meta.url)));
  for (const name of ["capabilities", "guard", "host-patch"]) assert(actual.some((p) => p.startsWith(join("scripts", "lib", name))));
  assert(actual.includes(join("scripts", "lib", "host-patch", "recovery.mjs")));
  console.log("语法扫描发现测试：新增入口、嵌套目录及三种脚本后缀全部覆盖");
} finally { rmSync(fixture, { recursive: true, force: true }); }

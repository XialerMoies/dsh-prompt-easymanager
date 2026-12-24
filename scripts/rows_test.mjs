// 行表 ↔ bundle patch 一致性：谁改了一边忘了另一边，这里会红。
import { readFileSync } from "node:fs";
import { ROWS, validateRows, renderRows, planeOf } from "./lib/capabilities/rows.mjs";

let pass = 0;
const fails = [];
const ok = (cond, label) => {
  if (cond) pass += 1;
  else fails.push(label);
};
const eq = (a, b, label) => ok(JSON.stringify(a) === JSON.stringify(b), `${label}（期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}）`);

// ── 行表本身 ──────────────────────────────────────────────────────────────
eq(validateRows().problems, [], "行表校验通过");
eq(ROWS.filter((r) => r.writesHost).every((r) => r.defaultDisabled === true), true, "会写宿主的行必须默认关");
eq(ROWS.some((r) => r.id === "dsh-prompt-easymanager-panel"), false, "client 半不占一行（走 dsh.client）");
eq(planeOf(ROWS[0]), "host", "核心行是宿主平面");
eq(planeOf({ inject: [], plane: undefined }), "agent", "没有 inject 也没有 plane → agent 平面");

// ── cordis.patch.yml 必须等于 renderRows() ────────────────────────────────
const strip = (text) =>
  text
    .split("\n")
    .filter((line) => line.trim() && !line.trim().startsWith("#"))
    .join("\n")
    .trimEnd();
const yml = readFileSync(new URL("../cordis.patch.yml", import.meta.url), "utf8");
eq(strip(yml), strip(renderRows()), "cordis.patch.yml 与行表一致（改一边必须改另一边）");

// ── package.json 的 exports / files 跟得上 ────────────────────────────────
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
ok(pkg.exports?.["./capabilities"] === "./capabilities.js", "exports 有 ./capabilities");
ok(pkg.exports?.["./strong"] === "./strong.js", "exports 有 ./strong");
for (const need of ["capabilities.js", "strong.js", "scripts/lib/guard/guard.mjs", "scripts/lib/host-patch/apply.mjs"]) {
  ok((pkg.files ?? []).includes(need), `files 里有 ${need}`);
}
const bad = (pkg.files ?? []).filter((f) => /_test\.mjs$/.test(f));
eq(bad, [], "files 里没有测试文件");

// ── strong.patch.yml 是 overlay：只能覆盖「已经存在的 row」 ─────────────
//    覆盖一个不存在的 id，dsh 只打一行 patch: entry ... not found 然后继续，
//    结果是半套配置生效 —— 最危险的失败形态，必须在测试里挡住。
{
  const overlay = readFileSync(new URL("../strong.patch.yml", import.meta.url), "utf8");
  const targets = [...overlay.matchAll(/^- id: (.+)$/gm)].map((m) => m[1].trim());
  ok(targets.length > 0, "overlay 有目标 row");
  const allowed = new Set([...ROWS.map((r) => r.id), "approval", "sandbox-policy", "permission"]);
  eq(targets.filter((id) => !allowed.has(id)), [], "overlay 只覆盖已知 row（拼错 id 会半套生效）");
  ok(!overlay.includes("- insert:"), "overlay 不插入新行");
}

console.log(`行表测试：${pass} 通过, ${fails.length} 失败`);
if (fails.length) {
  console.log("失败项：");
  for (const f of fails) console.log("  - " + f);
  process.exitCode = 1;
}

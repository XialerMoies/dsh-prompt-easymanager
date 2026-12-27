import assert from "node:assert/strict";
import { listSectionsForAgent } from "./lib/session-sections.mjs";
import { buildConfigPreview } from "./lib/config-preview.mjs";
import { handleSections } from "./lib/routes/sections.mjs";
import { normalizeSelection, projectSelection } from "./lib/prompt-selection.mjs";

const readOriginal = Symbol("read-original");
const input = [
  { name: "harness:identity", text: "identity" },
  { name: "dsh-purge", text: "plugin contribution" },
  { name: "dshpg-capabilities", text: "capabilities contribution" },
  { name: "community:custom", text: "unidentified contribution" },
  { name: "em:head", text: "self contribution" },
];
const agent = { id: "test", ctx: { systemPrompt: {
  async assemble(context) { assert.equal(context[readOriginal], true); return { sections: input }; },
  layers: { merge(_scope, read) { return read({ sections: new Map([
    ["harness:identity", [{ definition: { name: "harness:identity" } }]],
    ["plan:policy", [{ definition: { name: "plan:policy" } }]],
  ]) }); } },
} } };
const found = await listSectionsForAgent({ agent, readOriginal, selfPrefix: "dsh-prompt-easymanager:", sessionIdOf: a => a.id });
const byName = name => found.sections.find(s => s.name === name);
assert.equal(byName("dsh-purge").provenance?.kind, "plugin", "第三方注入不是官方原文");
assert.equal(byName("dsh-purge").provenance?.label, "purge");
assert.equal(byName("dshpg-capabilities").provenance?.kind, "plugin");
assert.equal(byName("harness:identity").provenance?.basis, "known-name", "只确认段名，不认证正文为官方原文");
assert.equal(byName("community:custom").provenance?.kind, "unknown");
assert.equal(byName("em:head"), undefined, "EM 自己的头尾仍从来源读取中排除");
assert.deepEqual(found.registration?.names, ["harness:identity", "plan:policy"], "注册信息与本次装配独立");
const preview = buildConfigPreview({ preset: { selection: { listed: ["plan:policy"], sections: {} } },
  sectionOverrides: { "plan:policy": { text: "saved rewrite" } }, nativeSections: found.sections });
assert.equal(preview.rows.find(s => s.label === "dsh-purge")?.source, "purge");
assert.equal(preview.rows.find(s => s.label === "community:custom")?.source, "来源未确认");
assert.ok(preview.conflicts.some(s => s.kind === "stale" && s.label.includes("本次未加载")), "当前缺席不能推断宿主永久删除");
assert.equal(preview.rows.filter(s => s.label === "plan:policy").length, 1, "未加载改写只列一份");
const state = { sectionOverrides: { "plan:policy": { text: "saved", original: "before" } } };
const response = await handleSections({ method: "GET" }, new URL("http://fixture/sections"), {
  SECTIONS_PATH: "/sections", injector: { listSections: async () => found }, readState: () => state,
  presetForSession: () => null, normalizeSelection, projectSelection, findEmptySlots: () => [], SECTION_SLOTS: [],
  OVERRIDE_ACTIONS: [], diag: {}, jsonOf: body => body,
});
assert.equal(response.untouched.find(s => s.name === "dsh-purge").provenance.kind, "plugin", "HTTP 保留来源");
assert.equal(response.stale[0].availability.state, "not-composed", "已注册但当前未装配与删除分开");
assert.equal(response.stale[0].action, "replace", "本次缺席仍返回已保存改写，供展开和编辑使用");
assert.equal(response.summary, "未应用改写", "无 EM 改写不把第三方装配称作全部原生");
console.log("段落来源与当前装配：全部通过");

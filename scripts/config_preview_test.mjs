import assert from "node:assert/strict";
import { buildConfigPreview, estimatePreviewTokens } from "./lib/config-preview.mjs";
import { projectSelection } from "./lib/prompt-selection.mjs";

const nativeSections = [
  { name: "a", text: "原生甲" },
  { name: "b", text: "原生乙" },
  { name: "c", text: "原生丙" },
  { name: "d", text: "原生丁" },
];
const selection = { listed: ["a"], excluded: ["a", "b"], sections: {}, known: ["a", "b", "c", "d"] };
const sectionOverrides = {
  a: { action: "replace", text: "改写甲" },
  b: { action: "replace", text: "未启用改写乙" },
  c: { action: "replace", text: "未启用改写丙" },
};
const result = buildConfigPreview({
  preset: { id: "p1", name: "投影验证", prompts: ["active", "disabled", "missing"], selection,
    controls: { enabled: false, text: { head: "不启用的配套正文" } } },
  prompts: [
    { id: "active", name: "有效提示词", mode: "append", text: "补充规则" },
    { id: "disabled", name: "关闭提示词", mode: "none", text: "不应注入" },
  ],
  sectionOverrides,
  nativeSections,
});

const projected = projectSelection({ native: nativeSections, selection: { ...selection, sections: sectionOverrides } });
assert.equal(result.title, "预设内容");
assert.equal(result.tokenEstimateComplete, false, "缺失个人提示词时明确标为不完整估算");
assert.equal(result.rows.find((row) => row.id === "rewrite:a")?.status, "rewritten", "改写副本与原生排除并存时，改写副本生效");
assert.equal(result.rows.find((row) => row.id === "native:b")?.status, "excluded", "排除原生副本时，即使有未启用改写也应排除");
assert.equal(result.rows.find((row) => row.id === "rewrite:b")?.status, "pending", "被排除的原生段仍保留未启用改写供查看");
assert.equal(result.rows.find((row) => row.id === "native:c")?.status, "selected", "未启用改写时实际使用原生正文");
assert.equal(result.rows.find((row) => row.id === "rewrite:c")?.status, "pending", "未启用改写单独标为待启用");
assert.equal(result.rows.find((row) => row.id === "native:d")?.status, "selected", "默认保留未触碰的原生段落");
assert.equal(result.rows.find((row) => row.id === "disabled")?.tokens, 0, "关闭的个人提示词不计入 token");
assert.equal(result.rows.find((row) => row.kind === "control")?.tokens, 0, "关闭的配套正文不计入 token");
assert.equal(result.exclusions.find((row) => row.name === "a")?.reason, "原生段落已排除，改写副本仍启用");
assert.equal(result.conflicts.some((row) => row.kind === "conflict"), false, "独立 tag 不再误报互相冲突");

const expectedActiveTokens = estimatePreviewTokens("补充规则") +
  estimatePreviewTokens("改写甲") +
  estimatePreviewTokens("原生丙") +
  estimatePreviewTokens("原生丁");
assert.equal(result.tokenEstimate, expectedActiveTokens, "估算只计入投影后有效的正文");
assert.equal(projected.plan.find((row) => row.name === "a")?.mode, "edited");
assert.equal(projected.plan.find((row) => row.name === "b")?.mode, "dropped");
assert.equal(projected.plan.find((row) => row.name === "c")?.mode, "pending");

const withoutNative = buildConfigPreview({
  preset: { name: "无会话快照", prompts: [], selection: { listed: [], excluded: [], sections: {} } },
});
assert.equal(withoutNative.tokenEstimateComplete, false);
assert.ok(withoutNative.conflicts.some((row) => row.kind === "unknown"));
assert.equal(withoutNative.rows.some((row) => row.status === "unknown"), true);

console.log("config preview projection ok");

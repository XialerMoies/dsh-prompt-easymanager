import assert from "node:assert/strict";
import { parsePresetBundle, serializePresetBundle, MAX_BYTES } from "./lib/preset-transfer.mjs";

const preset = { name: "编码预设", note: "demo", prompts: ["p1"], selection: { listed: ["harness:identity"], excluded: [], sections: {}, known: [] } };
const markdown = serializePresetBundle({
  preset,
  prompts: [{ id: "p1", name: "规范", description: "说明", category: "domain", mode: "append", order: 950, text: "# 标题\n```js\n---\n```" }],
  sectionOverrides: { "harness:identity": { text: "改写正文", original: "原文", originalHash: "abc" } },
});
const roundTrip = parsePresetBundle(markdown);
assert.equal(roundTrip.format, "dsh-prompt-preset");
assert.equal(roundTrip.preset.prompts[0].text, "# 标题\n```js\n---\n```");
assert.equal(roundTrip.preset.sectionOverrides["harness:identity"].text, "改写正文");
assert.throws(() => parsePresetBundle("# nope"), /不是 dsh/);
const legacy = () => ({ format: "dsh-prompt-preset", version: 1, preset: {
  name: "旧格式", note: "", selection: preset.selection,
  prompts: [{ id: "p1", name: "提示词", text: "正文", mode: "append", order: 950, category: "domain", description: "" }], sectionOverrides: {},
} });
const wrap = (value) => "```json dsh-prompt-easymanager\n" + JSON.stringify(value, null, 2) + "\n```\n";
const duplicate = legacy(); duplicate.preset.prompts.push({ ...duplicate.preset.prompts[0] });
assert.throws(() => parsePresetBundle(wrap(duplicate)), /id 重复/);
const badSection = legacy(); badSection.preset.sectionOverrides.x = null;
assert.throws(() => parsePresetBundle(wrap(badSection)), /格式不正确/);
assert.equal(parsePresetBundle(wrap(legacy())).preset.prompts[0].text, "正文");
assert.equal(parsePresetBundle("\uFEFF" + wrap(legacy()).replace(/\n/g, "\r\n")).version, 1);
assert.equal(roundTrip.version, 2);
assert.equal(parsePresetBundle(markdown.replace("改写正文", "直接编辑后的正文")).preset.sectionOverrides["harness:identity"].text, "直接编辑后的正文");
for (const text of ["", "\n", "line\n\n", "a\r\nb\r\n", "```json dsh-prompt-easymanager\n{}\n```\n````\n{{literal}}\n<script>alert(1)</script>"]) {
  const file = serializePresetBundle({ preset, prompts: [{ id: "p1", name: "原样正文", mode: "append", order: 100, text }] });
  assert.equal(parsePresetBundle(file).preset.prompts[0].text, text);
}
for (const [change, expected] of [
  [(d) => { d.version = 99; }, /格式版本/],
  [(d) => { d.preset.prompts[0].id = "../escape"; }, /id 格式/],
  [(d) => { d.preset.prompts[0].id = "CON"; }, /id 格式/],
  [(d) => { d.preset.prompts[0].mode = "replace"; }, /模式不支持/],
  [(d) => { d.preset.prompts[0].order = "950"; }, /order/],
  [(d) => { d.preset.selection = { ...d.preset.selection, listed: "x" }; }, /名称数组/],
  [(d) => { d.preset.selection = { ...d.preset.selection, known: ["constructor"] }; }, /名称数组/],
  [(d) => { d.preset.name = " "; }, /不能为空/],
]) {
  const input = legacy(); change(input); assert.throws(() => parsePresetBundle(wrap(input)), expected);
}
assert.throws(() => parsePresetBundle("x".repeat(MAX_BYTES + 1)), /最大 1 MB/);
assert.throws(() => parsePresetBundle(markdown.replace("text dsh-prompt-body:prompt-1", "text dsh-prompt-body:wrong")), /文本块缺失/);
assert.throws(() => parsePresetBundle(markdown + wrap(legacy())), /多份元数据/);
assert.throws(() => parsePresetBundle(wrap(legacy()).slice(0, -5)), /未闭合/);
assert.throws(() => serializePresetBundle({ preset, prompts: [{ id: "p1", name: "过长", mode: "append", order: 1, text: "汉".repeat(MAX_BYTES / 2) }] }), /超过 1 MB/);
console.log("预设格式测试：旧格式兼容、可编辑正文往返、坏文件与大小限制全部通过");

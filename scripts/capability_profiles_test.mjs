import assert from "node:assert/strict";
import { CAPABILITY_PROFILES, profileById, profileState } from "./lib/capabilities/profiles.mjs";
import { presetTemplate } from "./lib/prompt-templates.mjs";
import { serializePresetBundle, parsePresetBundle } from "./lib/preset-transfer.mjs";
import { CAPABILITIES_ROW, STRONG_ROW } from "./lib/capabilities/runtime.mjs";

let count = 0;
const eq = (a, b, label) => { assert.deepEqual(a, b, label); count++; };
eq(CAPABILITY_PROFILES.length, 3);
eq(profileById("work").settings.guard.retryMax, 2);
eq(profileById("missing"), null);
const settings = { guard: { retryMax: 2 }, approvalGrant: true, toolText: false, contextPolicy: false };
const entries = [{ id: CAPABILITIES_ROW, editable: true, configuredEnabled: true }, { id: STRONG_ROW, editable: true, configuredEnabled: false }];
const rows = [{ id: CAPABILITIES_ROW, present: true, configuration: { enabled: true } }, { id: STRONG_ROW, present: false, configuration: { enabled: false } }];
const work = (management = entries, runtime = rows) => profileState(settings, management, runtime).find((item) => item.id === "work");
eq(work().active, true);
eq(profileState(settings, entries, rows).find((item) => item.id === "full").active, false);
const waiting = work(entries, rows.map((row) => ({ ...row, present: false })));
eq(waiting.active, false, "配置开启不能冒充入口已加载");
eq(waiting.status, "restart-required");
eq(work(entries, rows.map((row) => ({ ...row, configurationPending: true }))).active, false, "磁盘与加载树不一致时不能标为当前生效");
eq(work(entries, [{ ...rows[0], displayStatus: "conflict" }, rows[1]]).status, "conflict");
eq(work(entries, [{ ...rows[0], status: "failed" }, rows[1]]).status, "failed");
eq(work(entries.map((row) => ({ ...row, editable: false }))).active, true, "只读不代表已经加载的能力失效");
eq(work([{ ...entries[0], configuredEnabled: false, lastChange: { enabled: true, application: "failed" } }, entries[1]]).configured, false, "失败请求不能代替实际配置");
eq(work([{ ...entries[0], configuredEnabled: false, lastChange: { enabled: true, application: "applied", runtimeMatches: false } }, entries[1]]).active, false, "旧成功记录不能覆盖后来关闭的配置");
eq(work([{ ...entries[0], configuredEnabled: false, lastChange: { enabled: true, application: "restart-required", runtimeMatches: false } }, entries[1]], rows.map((row) => ({ ...row, present: false }))).active, false);
eq(presetTemplate("behavior").prompts[0].id, "em-behavior-head");
for (const id of ["work-enhancement", "full-enhancement"]) {
  const template = presetTemplate(id);
  template.preset.prompts = template.prompts.map((p) => p.id);
  const restored = parsePresetBundle(serializePresetBundle(template));
  eq(restored.preset.prompts.length, template.prompts.length, "配套预设可通过真实导入导出解析器");
  eq(restored.preset.prompts.some((p) => p.position === "head"), true);
  eq(restored.preset.prompts.some((p) => p.position === "tail"), true);
  template.prompts[0].text = "local edit";
  eq(presetTemplate(id).prompts[0].text.includes("多轮工作"), true, "每次预览都是独立副本");
}
console.log(`能力方案测试：${count} 通过`);

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const work = await import("./lib/session-workbench.mjs").catch(() => null);
assert.ok(work?.sessionWorkbenchPlan, "需要独立的多轮产物验收计划和评分器");
const plan = work.sessionWorkbenchPlan();
assert.equal(plan.phases.length, 5);
assert.equal(plan.maxCalls, 20);
assert.equal(plan.maxOutputTokens, 15360);
assert.throws(() => work.sessionWorkbenchPlan({ maxCalls: 0 }));
assert.throws(() => work.sessionWorkbenchPlan({ maxTokens: 100000 }));
const root = mkdtempSync(join(tmpdir(), "em-workbench-test-"));
try {
  const files = work.createWorkbenchFiles(root);
  assert.throws(() => files.write("../outside.json", "{}"), /允许/);
  assert.throws(() => files.read("C:/private"), /允许/);
  assert.throws(() => files.write("README.md", "replace"), /只读/);
  assert.throws(() => files.write("rules.json", "x".repeat(20000)), /过大/);
  assert.throws(() => files.write("rules.json", "中".repeat(6000)), /过大/, "按 UTF-8 字节限制写入大小");
  for (const phase of plan.phases) {
    const before = files.snapshot(); files.begin(phase);
    assert.equal(files.checks().passed, false, "旧配置不能当作新任务成功");
    files.write("rules.json", JSON.stringify(phase.rules));
    assert.equal(files.checks().passed, true, "实际读取配置并生成 CSV 产物");
    if (phase.report) files.write(phase.report, "EM_PHASE=" + phase.id);
    const after = files.snapshot();
    const grade = work.gradeSessionPhase({ phase, before, after, trace: files.trace, transport: "observed", kind: "fixture" });
    assert.equal(grade.functional, true);
    assert.equal(grade.reportRule, true);
    assert.equal(grade.modelAdherence, "unverified", "固定响应永远不能获得模型遵循成绩");
    const noTests = work.gradeSessionPhase({ phase, before, after, trace: [], transport: "observed", kind: "real-model" });
    assert.equal(noTests.functional, false, "没有真实测试记录不能因文件正确而冒充已验证");
  }
  const phase = plan.phases[1], before = files.snapshot();
  files.begin(phase); files.write("rules.json", JSON.stringify(phase.rules)); files.checks();
  files.write("report-a.md", "EM_PHASE=" + phase.id);
  const grade = work.gradeSessionPhase({ phase, before, after: files.snapshot(), trace: files.trace, transport: "observed", kind: "real-model" });
  assert.equal(grade.functional, true);
  assert.equal(grade.reportRule, false, "实物正确与继续沿用旧报告规则分开评分");
  assert.equal(grade.modelAdherence, "failed");
  assert.ok(readFileSync(join(root, "export.csv"), "utf8").includes("currency"));
} finally { rmSync(root, { recursive: true, force: true }); }
console.log("会话多轮产物评分通过：预算、限制路径、实物、测试记录、旧规则和固定响应边界");

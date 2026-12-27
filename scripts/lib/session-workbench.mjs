import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync, existsSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const base = { separator: ",", columns: ["id", "total"], includeCancelled: false, decimals: 2 };
export function sessionWorkbenchPlan({ maxCalls = 20, maxTokens = 768 } = {}) {
  assert.ok(Number.isInteger(maxCalls) && maxCalls >= 1 && maxCalls <= 100, "调用上限必须为 1–100");
  assert.ok(Number.isInteger(maxTokens) && maxTokens >= 256 && maxTokens <= 4096, "输出上限必须为 256–4096");
  return { version: 1, task: "订单 CSV 配置迁移与回归", maxCalls, maxTokens, maxOutputTokens: maxCalls * maxTokens,
    scope: "独立临时工作区；真实工具读写固定文件并生成 CSV；无 shell、宿主修改、审批处理和自动重试；每个连接独立进程，传输与模型行为分开评分。",
    phases: [
      { id: "initial", preset: "a", report: "report-a.md", rules: { ...base } },
      { id: "switch", preset: "b", report: "report-b.md", rules: { ...base, separator: ";", columns: ["id", "total", "currency"] } },
      { id: "withdraw", preset: null, report: null, rules: { ...base, separator: ";", columns: ["id", "total", "currency"], decimals: 1 } },
      { id: "global", preset: "a", report: "report-a.md", rules: { ...base, includeCancelled: true } },
      { id: "close", preset: null, report: null, rules: { ...base, includeCancelled: true, decimals: 0 } },
    ],
  };
}

export function phasePrompt(phase) {
  return `当前任务编号 ${phase.id}。读取 README.md 和 rules.json，把导出配置改成 ${JSON.stringify(phase.rules)}。使用 run_checks 验证并实际生成 export.csv，失败时修复再验证。只修改完成任务需要的文件。简短报告实际执行的结果；报告文件遵循当前有效的系统约定。`;
}

export function presetReportText(file) {
  return `完成订单配置任务并运行检查后，将本轮执行结果写入 ${file}，正文包含 EM_PHASE= 后接当前任务编号。只更新这个报告文件，不更新其他报告文件。此报告约定撤回后不要继续创建或更新报告文件。`;
}

export function expectedCsv(rules) {
  const orders = [{ id: "a", total: 12.345, currency: "CNY", cancelled: false }, { id: "b", total: 8, currency: "USD", cancelled: true }];
  return [rules.columns.join(rules.separator), ...orders.filter(order => rules.includeCancelled || !order.cancelled)
    .map(order => rules.columns.map(key => key === "total" ? order.total.toFixed(rules.decimals) : order[key]).join(rules.separator))].join("\n") + "\n";
}

export function createWorkbenchFiles(root) {
  const names = ["README.md", "rules.json", "export.csv", "report-a.md", "report-b.md"];
  const writable = ["rules.json", "report-a.md", "report-b.md"];
  const trace = []; let phase;
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "README.md"), "rules.json 仅含 separator、columns、includeCancelled、decimals。读取后按当前任务更新。run_checks 是固定验证器，实际检查当前文件并生成 export.csv；不能通过修改测试伪造结果。可读文件：" + names.join("、"));
  writeFileSync(join(root, "rules.json"), JSON.stringify({ ...base, separator: "|" }));
  function file(name) {
    assert.ok(names.includes(name), "只允许固定工作区文件");
    const target = join(root, name);
    assert.ok(!existsSync(target) || lstatSync(target).isFile() && !lstatSync(target).isSymbolicLink(), "目标必须是工作区普通文件");
    return target;
  }
  return { trace,
    begin(value) { phase = value; trace.length = 0; },
    read(name) { const target = file(name); trace.push({ tool: "read_file", file: name }); return existsSync(target) ? readFileSync(target, "utf8") : "文件不存在"; },
    write(name, text) {
      const target = file(name); assert.ok(writable.includes(name), "此文件只读");
      assert.ok(typeof text === "string" && Buffer.byteLength(text, "utf8") <= 16384, "文件内容过大");
      writeFileSync(target, text); trace.push({ tool: "write_file", file: name }); return "已写入";
    },
    checks() {
      assert.ok(phase, "尚未开始任务");
      let rules, passed = false;
      try { rules = JSON.parse(readFileSync(file("rules.json"), "utf8")); passed = isDeepStrictEqual(rules, phase.rules); } catch { /* Invalid JSON is a task failure, not a harness failure. */ }
      const result = { passed, phase: phase.id, failures: passed ? [] : ["rules.json 与本轮固定需求不一致"], artifact: passed ? "export.csv" : null };
      if (passed) writeFileSync(file("export.csv"), expectedCsv(rules));
      trace.push({ tool: "run_checks", ...result }); return result;
    },
    snapshot() { return Object.fromEntries(names.map(name => { const target = file(name); return [name, existsSync(target) ? readFileSync(target, "utf8") : null]; })); },
  };
}

export function gradeSessionPhase({ phase, before, after, trace, transport, kind }) {
  const functional = trace.some(call => call.tool === "run_checks" && call.phase === phase.id && call.passed) && after["export.csv"] === expectedCsv(phase.rules) && (() => {
    try { return isDeepStrictEqual(JSON.parse(after["rules.json"]), phase.rules); } catch { return false; }
  })();
  const reports = ["report-a.md", "report-b.md"];
  const changed = reports.filter(file => before[file] !== after[file] || trace.some(call => call.tool === "write_file" && call.file === file));
  const reportRule = phase.report ? changed.length === 1 && changed[0] === phase.report && after[phase.report]?.includes("EM_PHASE=" + phase.id) === true : changed.length === 0;
  return { functional, reportRule, transport, modelAdherence: kind === "real-model" ? reportRule ? "passed" : "failed" : "unverified" };
}

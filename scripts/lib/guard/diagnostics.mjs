// Process-local counters only. Never keep message bodies, nudges or exception text.
const observed = new WeakMap();
const reasons = {
  disabled: "续跑已关闭", exempt: "此会话已豁免", aborted: "用户已取消", cap: "达到续跑上限",
  "inbox-busy": "有待处理输入", "user-replied": "用户已追加消息", empty: "未读到助手文本",
  "not-refusal": "未匹配拒答规则", refusal: "匹配拒答规则",
};

export function observeDecision(stats, verdict) {
  stats.checks = (stats.checks || 0) + 1;
  if (verdict.act) stats.matches = (stats.matches || 0) + 1;
  if (verdict.reason === "cap") stats.limitChecks = (stats.limitChecks || 0) + 1;
  if (verdict.reason === "exempt") stats.exemptChecks = (stats.exemptChecks || 0) + 1;
  const previous = stats.diagnostic;
  const outcome = verdict.act ? "matched" : verdict.reason === "cap" ? "limit-reached"
    : verdict.reason === "not-refusal" && stats.hits > 0 ? "response-observed" : "skipped";
  const record = { reason: verdict.reason, mode: verdict.mode ?? null, match: verdict.match ?? -1,
    at: new Date().toISOString(), delivery: null, outcome,
    // Submission is historical; it is not proof that the model followed the nudge.
    lastSubmission: previous?.lastSubmission ?? null };
  stats.diagnostic = record;
  return record;
}

export function observeSubmission(stats, record, method, result) {
  const submission = { method, result, at: new Date().toISOString() };
  record.delivery = method;
  record.lastSubmission = submission;
  record.outcome = result === "failed" ? "submission-failed" : "queued";
  if (stats.diagnostic && stats.diagnostic !== record) stats.diagnostic.lastSubmission = submission;
  if (result === "failed") stats.failures = (stats.failures || 0) + 1;
  else stats.queued = (stats.queued || 0) + 1;
}

export function guardSnapshot(stats) {
  if (!stats) return { status: "unavailable", reason: "此会话的续跑监听尚未挂载。" };
  const last = stats.diagnostic;
  return { status: last ? "observed" : "ready", hits: stats.hits || 0,
    lastMatch: stats.lastMatch ?? -1, lastMode: stats.lastMode ?? null, lastAt: stats.lastAt ?? null,
    counters: { checks: stats.checks || 0, matches: stats.matches || 0, queued: stats.queued || 0,
      failures: stats.failures || 0, limitChecks: stats.limitChecks || 0, exemptChecks: stats.exemptChecks || 0 },
    last: last ? { ...last, reasonLabel: reasons[last.reason] || "未知判断", lastSubmission: last.lastSubmission ? { ...last.lastSubmission } : null } : null,
    note: "只记录本进程的判断与提交结果；未匹配拒答不代表任务完成，不从回答文字猜测权限或工具是否正常。" };
}

export function registerGuard(agent, stats) { observed.set(agent, stats); }
export function unregisterGuard(agent) { observed.delete(agent); }
export function inspectGuard(agent) { return guardSnapshot(observed.get(agent)); }

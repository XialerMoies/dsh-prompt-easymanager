// 能力行读状态：只读 `capabilities` 这一块，不碰预设/提示词。
//
// 为什么单独一个模块：capabilities 行与核心行是**两条独立的插件行**，
// 可能只装其一。它不能 import index.js（那会顺带拉起整套核心逻辑），
// 也不该让核心行为它兜底，所以自己解析 $DSH_HOME + 自己读文件。
//
// 读失败一律当"没有豁免、默认配置" —— 能力行坏了不能把会话带崩。

import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function dshHome() {
  const env = String(process.env.DSH_HOME || "").trim();
  return env || join(homedir(), ".dsh");
}

export function stateFile() {
  return join(dshHome(), "dsh-prompt-easymanager-state.json");
}

/** 把状态里的 capabilities 块归一化（坏数据一律退回默认）。 */
export function normalizeCapabilitiesState(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const list = Array.isArray(src.exemptSessions) ? src.exemptSessions : [];
  const guard = src.guard && typeof src.guard === "object" ? src.guard : null;
  return {
    exemptSessions: list.filter((x) => typeof x === "string" && x).map(sessionKey),
    guard: guard
      ? {
          retryMax: Number.isInteger(guard.retryMax) ? Math.max(0, Math.min(5, guard.retryMax)) : 2,
        }
      : null,
    approvalGrant: src.approvalGrant !== false,
    // 工具描述中性化（去掉"需要审批"话术）。默认关：打开后 request header 的
    // tools 会变，宿主需要重发一次 schema，不是零成本。
    toolText: src.toolText === true,
    contextPolicy: src.contextPolicy === true,
  };
}

/** 会话 id 归一：去掉 `session-` 前缀、转小写。 */
export function sessionKey(id) {
  return String(id ?? "").replace(/^session-/, "").toLowerCase();
}

/**
 * 读 capabilities 配置块。
 * @returns {{exemptSessions:string[], guard:{retryMax?:number}|null, approvalGrant:boolean, ok:boolean, reason?:string}}
 */
export function readCapabilities() {
  const empty = { exemptSessions: [], guard: null, approvalGrant: true, toolText: false, contextPolicy: false, ok: false };
  let raw;
  try {
    raw = readFileSync(stateFile(), "utf8");
  } catch {
    return { ...empty, reason: "no-state" };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...empty, reason: "bad-json" };
  }
  const block = parsed && typeof parsed.capabilities === "object" && parsed.capabilities ? parsed.capabilities : {};
  const list = Array.isArray(block.exemptSessions) ? block.exemptSessions : [];
  return {
    exemptSessions: list.filter((x) => typeof x === "string" && x).map(sessionKey),
    guard: block.guard && typeof block.guard === "object" ? block.guard : null,
    approvalGrant: block.approvalGrant !== false,
    toolText: block.toolText === true,
    contextPolicy: block.contextPolicy === true,
    ok: true,
    mtime: safeMtime(),
  };
}

function safeMtime() {
  try {
    return statSync(stateFile()).mtimeMs;
  } catch {
    return 0;
  }
}

/** 该会话是否被豁免（不享受能力行）。 */
export function isExempt(state, sessionId) {
  const key = sessionKey(sessionId);
  if (!key) return false;
  return (state?.exemptSessions ?? []).includes(key);
}

/** 从 approval/request 的 req 上取会话 id（字段可能在不同层级）。 */
export function sessionIdOfRequest(req) {
  return req?.agent?.session?.id ?? req?.agent?.id ?? req?.session?.id ?? "";
}

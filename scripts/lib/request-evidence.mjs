import { createHash } from "node:crypto";
import { sessionKey } from "./session-identity.mjs";
import { editorRevision } from "./editor-revision.mjs";
import { presetForSession } from "./presets.mjs";

const textOf = content => typeof content === "string" ? content : Array.isArray(content)
  ? content.filter(block => block?.type === "text").map(block => block.text || "").join("\n") : "";
const hash = text => createHash("sha256").update(text).digest("hex");
const LIMIT = 128000;
const SECTION_LIMIT = 512;

// Saved EM configuration only; independent of assembly and transport evidence.
export function savedConfigurationRevision(state, library, sessionId) {
  const bindingId = Object.keys(state.assignments ?? {}).find(id => sessionKey(id) === sessionKey(sessionId)) ?? sessionId;
  const effective = presetForSession({ sessionId: bindingId, assignments: state.assignments, global: state.global, presets: state.presets });
  const preset = effective.preset;
  const selection = preset?.selection ?? {};
  return editorRevision({
    id: effective.id, source: effective.source, selection,
    prompts: (preset?.prompts ?? []).map(id => ({ id, prompt: library.resolve(id) ?? null })),
    overrides: (selection.listed ?? []).map(name => ({ name, value: state.sectionOverrides?.[name] ?? null })),
  });
}

// Text digests only. Empty slots are equivalent to absent sections; this does
// not compare order, runtime contexts, tools or adapter/network projection.
export function sectionSnapshot(sections) {
  if (!Array.isArray(sections) || sections.length > SECTION_LIMIT) return { status: "unknown" };
  const items = [], names = new Set();
  for (const section of sections) {
    if (typeof section?.name !== "string" || !section.name || names.has(section.name) || typeof section.text !== "string") return { status: "unknown" };
    names.add(section.name);
    if (section.retire) continue;
    if (section.interpolate !== false && section.text.includes("{{")) return { status: "unknown" };
    const text = section.text.trim();
    if (text) items.push({ name: section.name, sha256: hash(text) });
  }
  return { status: "observed", items: items.sort((a, b) => a.name.localeCompare(b.name)) };
}

function admittedSections(request) {
  const sections = new Map();
  let complete = !textOf(request.system), seen = false;
  for (const message of request.messages ?? []) {
    if (message?.role !== "system") continue;
    const source = message.source;
    if (source?.kind !== "system-prompt" || !Array.isArray(source.sections)) { complete = false; continue; }
    seen = true;
    if (source.reset === true) { sections.clear(); complete = true; }
    if (source.sections.length > SECTION_LIMIT) return { status: "unknown" };
    for (const item of source.sections) {
      if (typeof item?.name !== "string" || !item.name || item.name.length > 1024) return { status: "unknown" };
      if (item.state === "retired") { sections.delete(item.name); continue; }
      const block = Array.isArray(message.content) && Number.isInteger(item.contentIndex) && message.content[item.contentIndex];
      if (item.state !== "active" || block?.type !== "text" || typeof block.text !== "string") return { status: "unknown" };
      const text = block.text.trim();
      if (text) sections.set(item.name, { name: item.name, sha256: hash(text) });
      else sections.delete(item.name);
      if (sections.size > SECTION_LIMIT) return { status: "unknown" };
    }
  }
  return seen && complete ? { status: "observed", items: [...sections.values()].sort((a, b) => a.name.localeCompare(b.name)) } : { status: "unknown" };
}

export function compareRequestSections(candidate, request) {
  if (!request?.id) return { status: "unobserved", note: "尚无调用，当前配置未经过调用核对。" };
  if (candidate?.status !== "observed" || request.sections?.status !== "observed") return { status: "unknown", note: "段落来源或渲染结果不完整，无法核对当前配置。" };
  const matched = JSON.stringify(candidate.items) === JSON.stringify(request.sections.items);
  return { status: matched ? "matched" : "different", note: matched
    ? "上次调用输入的段落正文与当前装配一致。"
    : "当前装配与上次调用不同，需在下一次调用后重新核对。" };
}

// Read-only, bounded process memory. No user/tool/reasoning content or transport credentials.
export function createRequestEvidence({ maxSessions = 32, configurationRevision } = {}) {
  maxSessions = Number.isInteger(maxSessions) ? Math.max(1, Math.min(32, maxSessions)) : 32;
  const latest = new Map();
  let serial = 0;
  const read = id => latest.get(sessionKey(id));
  function observe(request, next) {
    // Diagnostics must never prevent the adapter from receiving its original call.
    try { return capture(request, next); } catch { return next(); }
  }
  function capture(request, next) {
    const key = request.sessionId && sessionKey(request.sessionId);
    if (!key || request.purpose) return next();
    let remaining = LIMIT;
    const systems = [];
    for (const [index, message] of [{ role: "system", content: request.system }, ...(request.messages ?? [])].entries()) {
      if (message?.role !== "system" || systems.length >= 200) continue;
      const text = textOf(message.content);
      if (!text) continue;
      const excerpt = text.slice(0, Math.max(remaining, 0)); remaining -= excerpt.length;
      systems.push({ index: index - 1, text: excerpt, chars: text.length, sha256: hash(text), truncated: excerpt.length < text.length });
    }
    let savedRevision = null;
    try { savedRevision = configurationRevision?.(request.sessionId) ?? null; } catch { /* Missing configuration evidence must not hide a real call. */ }
    const entry = { id: ++serial, at: new Date().toISOString(), configurationRevision: savedRevision, provider: request.provider, model: request.model,
      boundary: "llm/stream", systems, systemDigest: hash(systems.map(message => message.sha256).join(":")),
      sections: admittedSections(request),
      messageRoles: (request.messages ?? []).slice(-200).map(message => message?.role),
      updateBoundary: {
        reminderCount: (request.messages ?? []).filter(message => message?.role === "user" &&
          /<system-reminder>\s*[\s\S]*?<\/system-reminder>/i.test(textOf(message.content))).length,
        systemPresent: systems.length > 0,
        source: "unknown",
        note: "仅识别调用输入中的提醒标记和 system 消息；不判断提醒来源、历史保留或适配器转换。",
      },
      tools: (request.tools ?? []).slice(0, 200).map(tool => ({ name: tool.name, sha256: hash(JSON.stringify(tool)) })),
      status: "started", reply: { status: "pending", text: "", chars: 0, truncated: false } };
    latest.delete(key); latest.set(key, entry);
    while (latest.size > maxSessions) latest.delete(latest.keys().next().value);
    return (async function* () {
      try {
        for await (const chunk of next()) {
          if (chunk?.type === "text-delta" && typeof chunk.text === "string") {
            entry.reply.chars += chunk.text.length;
            entry.reply.text += chunk.text.slice(0, Math.max(0, 4000 - entry.reply.text.length));
          }
          if (chunk?.type === "finish") {
            const failed = chunk.reason?.kind === "error";
            entry.status = failed ? "failed" : "completed";
            entry.reply.status = failed ? "failed" : entry.reply.chars ? "observed" : "empty";
          }
          yield chunk;
        }
        if (entry.status === "started") { entry.status = "incomplete"; entry.reply.status = "incomplete"; }
      } catch (error) { entry.status = "failed"; entry.reply.status = "failed"; throw error; }
      finally {
        if (entry.status === "started") { entry.status = "cancelled"; entry.reply.status = "incomplete"; }
        entry.reply.truncated = entry.reply.chars > entry.reply.text.length;
      }
    })();
  }
  return {
    observe,
    inspect(id) {
      const value = read(id);
      return value ? { status: "observed", ...structuredClone(value),
        projection: { status: "unobserved", note: "未抓取当前连接适配器转换后的 HTTP 报文；请求投影待核验。" },
        note: "实际经过 llm/stream 的适配器调用输入；后续监听或适配器仍可转换。不是网络报文，也不证明模型遵循。" }
        : { status: "unobserved", note: "本进程尚未观察到此会话的模型调用；不会为核对而自动发送消息。" };
    },
    remove(id) { latest.delete(sessionKey(id)); },
    clear() { latest.clear(); },
  };
}

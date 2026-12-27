/**
 * 读取 DSH 当前会话的原生系统提示词段落。
 *
 * 这部分只负责组装和过滤 section；会话查找、覆盖注入和状态管理留在
 * session-injection.mjs，避免注入器文件同时承载展示查询逻辑。
 */
import { FRAMING_NAMES } from "./prompt-framing.mjs";
import { visibleSectionDefinitions } from "./host-api.mjs";
import { sectionProvenance } from "./section-provenance.mjs";
export async function listSectionsForAgent({ agent, readOriginal, selfPrefix, sessionIdOf }) {
  if (!agent) {
    return { outcome: "awaiting-agent", error: "当前没有打开的会话，暂时无法读取原生系统提示词。", sections: [] };
  }
  const sp = agent.ctx?.systemPrompt;
  if (!sp || typeof sp.assemble !== "function") {
    return { outcome: "no-assemble-api", error: "该 agent 上取不到 systemPrompt.assemble", sections: [] };
  }

  let assembly;
  try {
    assembly = await sp.assemble({ agent, scope: agent, [readOriginal]: true });
  } catch (err) {
    return { outcome: "assemble-threw", error: `组装失败：${err?.message ?? String(err)}`, sections: [] };
  }

  const sections = (assembly?.sections ?? [])
    .filter((s) => s && typeof s.name === "string")
    .filter((s) => !s.name.startsWith(selfPrefix))
    .filter((s) => !FRAMING_NAMES.includes(s.name))
    .map((s, index) => ({
      name: s.name,
      index,
      text: typeof s.text === "string" ? s.text : "",
      provenance: sectionProvenance(s),
    }));
  let registration = { outcome: "unknown", names: [] };
  try {
    if (typeof sp.layers?.merge === "function") {
      registration = { outcome: "ok", names: visibleSectionDefinitions(sp, agent).map(section => section.name).filter(name => typeof name === "string") };
    }
  } catch { /* An unavailable registry cannot establish that a section was removed. */ }
  return { outcome: "ok", agentId: sessionIdOf(agent), sections, registration };
}

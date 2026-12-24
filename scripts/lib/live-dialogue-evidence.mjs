// Evaluate incremental instructions independently of whether the model follows them.
const textKinds = new Set(["text", "input_text", "output_text"]);
export const contentText = content => typeof content === "string" ? content : (content ?? []).filter(block => textKinds.has(block.type)).map(block => block.text).filter(Boolean).join("\n\n").trim();

// Keep textual delivery evidence, excluding private reasoning and opaque replay state.
export function projectMessages(messages) {
  return messages.filter(message => message.role).map(message => ({
    role: message.role, content: contentText(message.content),
    ...(message.source?.kind === "system-prompt" ? { source: structuredClone(message.source) } : {}),
  }));
}

export function projectWireBody(body) {
  const fields = ["model", "instructions", "system", "max_output_tokens", "max_tokens", "stream", "reasoning"];
  return {
    ...Object.fromEntries(fields.filter(key => key in body).map(key => [key, body[key]])),
    ...(Array.isArray(body.input) ? { input: projectMessages(body.input) } : {}),
    ...(Array.isArray(body.messages) ? { messages: projectMessages(body.messages) } : {}),
  };
}

export function inspectDelivery({ envelope, wire, active, updateMode }) {
  const current = new Map();
  const groups = [], invalidNotices = [];
  for (const message of envelope.messages) {
    const source = message.source;
    if (source?.kind !== "system-prompt") continue;
    if (source.reset) current.clear();
    for (const section of source.sections ?? []) {
      const previous = current.get(section.name);
      const value = contentText([message.content[section.contentIndex]].filter(Boolean));
      const notices = (section.noticeIndex ?? []).map(index => contentText([message.content[index]])).join("\n");
      const removed = section.state === "retired" || !value;
      const notice = removed ? `The earlier instructions from ${section.name} no longer apply.` : `The following replaces the earlier instructions from ${section.name}.`;
      if (!source.reset && (section.state === "retired" || (previous && previous !== value)) && !notices.includes(notice)) invalidNotices.push(section.name);
      if (removed) current.delete(section.name); else current.set(section.name, value);
    }
    const text = contentText(message.content);
    if (text) groups.push(text);
  }
  const canonical = entries => JSON.stringify([...entries].sort(([a], [b]) => a.localeCompare(b)));
  const stateMatches = canonical(current) === canonical(active.map(section => [section.name, section.text.trim()]));
  const body = wire?.body ?? {};
  const transport = [
    ...(body.instructions ? [{ role: "system", content: body.instructions }] : []),
    ...(body.system ? [{ role: "system", content: body.system }] : []),
    ...(body.input ?? body.messages ?? []),
  ].filter(message => message.role).map(message => ({ role: message.role, text: contentText(message.content) }));
  let cursor = -1;
  const wireCarriesInstructions = groups.length > 0 && groups.every((text, index) => {
    const reminder = index > 0 && updateMode === "reminder";
    const expectedText = reminder ? `<system-reminder>\n${text.replaceAll("</system-reminder>", "<\\/system-reminder>")}\n</system-reminder>` : text;
    const expectedRole = reminder ? "user" : "system";
    const next = transport.findIndex((message, i) => i > cursor && message.role === expectedRole && message.text === expectedText);
    if (next < 0) return false;
    cursor = next;
    return true;
  });
  return { stateMatches, noticesValid: invalidNotices.length === 0, invalidNotices, wireCarriesInstructions, updateMode, systemGroups: groups.length };
}

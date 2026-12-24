import { createHash } from "node:crypto";

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(
    Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => [key, canonical(value[key])]),
  );
  return value;
}

export function editorRevision(value) {
  return value == null ? null : createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}

export function presetRevision(value) {
  if (!value) return null;
  return editorRevision({ name: value.name, prompts: value.prompts, selection: value.selection, note: value.note, controls: value.controls });
}

export function promptRevision(library, id) {
  const entry = library.raw().find((item) => item?.id === id);
  return entry ? editorRevision({ entry, text: library.resolve(id)?.text ?? null }) : null;
}

// Older integrations may omit the token. The editor always sends the revision
// captured when editing started, including null for a new item.
export function editConflict(body, currentRevision) {
  return Object.hasOwn(body ?? {}, "expectedRevision") && body.expectedRevision !== currentRevision
    ? { ok: false, outcome: "edit-conflict", error: "内容已被其他页面或程序修改，本次未保存。草稿已保留，请重新读取并核对。" }
    : null;
}

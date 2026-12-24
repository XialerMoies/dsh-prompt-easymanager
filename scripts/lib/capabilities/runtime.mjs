// Process-local activation is authoritative. Disk presence is only history.
export const CAPABILITIES_ROW = "dsh-prompt-easymanager-capabilities";
export const STRONG_ROW = "dsh-prompt-easymanager-strong";
const entries = new Map();

export function activateRow(id, details = {}) {
  const owner = {};
  const entry = { status: "active", ...details, owner };
  entries.set(id, entry);
  return () => {
    if (entries.get(id)?.owner === owner) entries.delete(id);
  };
}

export function failRow(id, error) {
  entries.set(id, { ...entries.get(id), status: "failed", error: String(error?.message ?? error) });
}

export function activeRow(id) {
  const entry = entries.get(id);
  return entry?.status === "active" ? entry : null;
}

export function rowState(id) {
  return entries.get(id)?.status ?? "inactive";
}

export function runtimeRows(definitions, history = []) {
  return definitions.map((row) => {
    const entry = entries.get(row.id);
    const previous = history.find((item) => item.id === row.id);
    return {
      id: row.id,
      name: row.name,
      status: entry?.status ?? "inactive",
      present: entry?.status === "active",
      error: entry?.error ?? null,
      seenAt: previous?.seenAt ?? null,
      stale: Boolean(previous?.seenAt) && entry?.status !== "active",
    };
  });
}

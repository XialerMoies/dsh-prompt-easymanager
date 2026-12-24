// Read only the packages used by a check; a source marker is evidence of modification, not proof of every effect.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

export const HOST_PACKAGES = ["system-prompt", "persona", "user-approval", "sandbox", "agent-loop", "llm", "agent", "session", "tools", "agent-preset-registry", "session-projection", "sandbox-policy", "permission-presets", "app-boot", "plugin-manager"];

export function inspectHost(pluginsRoot, names = HOST_PACKAGES) {
  const files = names.map((name) => {
    const file = pluginsRoot ? join(pluginsRoot, "dsh-" + name, "lib", "index.js") : null;
    try {
      if (!file) throw new Error("未定位宿主目录");
      const source = readFileSync(file, "utf8");
      const markers = ["[dsh-purge]", "[dsh-em]"].filter((marker) => source.includes(marker));
      return { name, file, status: markers.length ? "modified" : "unmarked", markers,
        approvalBypass: name === "user-approval" && source.includes("[dsh-purge] approval bypass"),
        sha256: createHash("sha256").update(source).digest("hex") };
    } catch (error) {
      return { name, file, status: "unreadable", markers: [], error: String(error?.message ?? error) };
    }
  });
  return { files, modified: files.filter((f) => f.status === "modified").map((f) => f.name),
    // No marker does not establish that the bytes are official. Release checks download official packages.
    basis: "source-markers" };
}

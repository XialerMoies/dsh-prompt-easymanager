import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

// Only shipped code/configuration is hashed; never prompt data or credentials.
export function sourceIdentity(root) {
  root = realpathSync(root);
  const files = readdirSync(root, { withFileTypes: true })
    .filter(row => row.isFile() && (/\.js$/.test(row.name) || /^(package\.json|.*\.patch\.yml)$/.test(row.name)))
    .map(row => row.name);
  const walk = (dir, prefix) => {
    for (const row of readdirSync(dir, { withFileTypes: true })) {
      if (row.isDirectory()) walk(join(dir, row.name), prefix + row.name + "/");
      else if (row.isFile() && /\.mjs$/.test(row.name)) files.push(prefix + row.name);
    }
  };
  walk(join(root, "scripts", "lib"), "scripts/lib/");
  const hash = createHash("sha256");
  for (const name of files.sort()) hash.update(name + "\0").update(readFileSync(join(root, name))).update("\0");
  return { root, fingerprint: hash.digest("hex"), files: files.length };
}

export function loadedIdentity(root, startedAt) {
  try { return { ...sourceIdentity(root), pid: process.pid, startedAt }; }
  catch { return { root, pid: process.pid, startedAt, fingerprint: null }; }
}

import { readdirSync } from "node:fs";
import { join } from "node:path";
const source = (name) => /\.(?:mjs|cjs|js)$/.test(name);
export function syntaxFiles(root) {
  const walk = (dir) => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() && !["node_modules", ".git"].includes(entry.name) ? walk(path) : entry.isFile() && source(entry.name) ? [path] : [];
  });
  return [...readdirSync(root, { withFileTypes: true }).filter((e) => e.isFile() && source(e.name)).map((e) => e.name), ...walk("scripts")].sort();
}

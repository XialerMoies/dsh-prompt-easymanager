// Read official package sources in memory. Never install, extract or execute them.
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";

export const REGISTRY = "https://registry.npmjs.org";
export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

export function archiveFiles(bytes, integrity, wanted) {
  const [algorithm, digest] = String(integrity).split("-");
  if (algorithm !== "sha512" || createHash(algorithm).update(bytes).digest("base64") !== digest) throw new Error("npm archive integrity mismatch");
  const tar = gunzipSync(bytes, { maxOutputLength: 128 * 1024 * 1024 });
  const files = {};
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const str = (a, b) => header.subarray(a, b).toString("utf8").replace(/\0.*$/s, "");
    const name = [str(345, 500), str(0, 100)].filter(Boolean).join("/");
    const rawSize = str(124, 136).trim();
    if (!/^[0-7]+$/.test(rawSize)) throw new Error("Unsupported tar size");
    const size = parseInt(rawSize, 8), start = offset + 512;
    if (start + size > tar.length) throw new Error("Truncated tar member");
    if ((header[156] === 0 || header[156] === 48) && wanted.includes(name)) {
      if (files[name]) throw new Error("Duplicate tar member: " + name);
      files[name] = tar.subarray(start, start + size);
    }
    offset = start + Math.ceil(size / 512) * 512;
  }
  for (const name of wanted) if (!files[name]) throw new Error("Missing tar member: " + name);
  return files;
}

async function download(url) {
  if (new URL(url).origin !== REGISTRY) throw new Error("Only official registry sources are allowed");
  const response = await fetch(url, { signal: AbortSignal.timeout(60000), redirect: "error" });
  if (!response.ok) throw new Error(`${response.status}: ${url}`);
  return response;
}

export async function registryManifest(name, version) {
  const data = await (await download(`${REGISTRY}/${encodeURIComponent(name)}/${version}`)).json();
  if (data.name !== name || data.version !== version) throw new Error("Registry manifest identity mismatch");
  return data;
}

export async function packageSources(manifest) {
  const wanted = ["package/package.json", "package/lib/index.js", "package/lib/types/index.d.ts"];
  const bytes = Buffer.from(await (await download(manifest.dist.tarball)).arrayBuffer());
  const files = archiveFiles(bytes, manifest.dist.integrity, wanted);
  const pkg = JSON.parse(files[wanted[0]]);
  if (pkg.name !== manifest.name || pkg.version !== manifest.version) throw new Error("Archive identity mismatch");
  return { source: files[wanted[1]].toString("utf8"), types: files[wanted[2]].toString("utf8"),
    sha256: sha256(files[wanted[1]]), typesSha256: sha256(files[wanted[2]]) };
}

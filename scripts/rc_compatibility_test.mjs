import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { archiveFiles } from "./lib/registry-source.mjs";
import { DSH_RC_VERSIONS, releaseVersions } from "./lib/release-versions.mjs";

assert.equal(new Set(DSH_RC_VERSIONS).size, 17);
assert.deepEqual(releaseVersions(), DSH_RC_VERSIONS);
for (const version of DSH_RC_VERSIONS) assert.deepEqual(releaseVersions(version), [version]);
assert.throws(() => releaseVersions("0.3.0-rc.999"), /不在/);
assert.throws(() => releaseVersions("0.4.0-alpha.1"), /不在/);
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
assert.deepEqual(pkg.dsh.compatibility.targetReleases, DSH_RC_VERSIONS, "manifest 目标必须与实际 CI 矩阵一致");
for (const version of DSH_RC_VERSIONS) {
  assert(["compatible", "unknown"].includes(pkg.dsh.compatibility.dshReleases[version]), version + " 缺少明确兼容状态");
  assert(pkg.dsh.compatibility.evidence[version], version + " 缺少证据说明");
}
const runtime = JSON.parse(readFileSync(new URL("../docs/reviews/dsh-rc-runtime-v0.5.2.json", import.meta.url), "utf8"));
assert.deepEqual(runtime.rows.map(row => row.version), DSH_RC_VERSIONS, "运行证据必须逐版完整");
assert.equal(runtime.workflow.conclusion, "success");
assert.match(runtime.testedCommit, /^[0-9a-f]{40}$/);
assert.match(runtime.artifactSha256, /^[0-9a-f]{64}$/);
for (const row of runtime.rows) {
  assert(row.completed && row.fullyVerified, row.version);
  assert.equal(row.failed + row.skipped, 0);
  assert.equal(row.scope, ["0.2.0-rc.2", "0.3.0-rc.2"].includes(row.version) ? "full" : "core");
  assert(row.assertions > 0 && row.passed === row.tests.length && row.passed >= 4, row.version);
  const ci = pkg.dsh.compatibility.evidence[row.version].ci;
  assert.equal(ci.runId, runtime.workflow.runId);
  assert.equal(ci.commit, runtime.testedCommit);
  assert.equal(ci.artifactSha256, runtime.artifactSha256);
  assert.equal(ci.scope, row.scope);
  assert.equal(ci.assertions, row.assertions);
}

function tarFile(name, body, type = "0") {
  const header = Buffer.alloc(512);
  header.write(name);
  header.write(Buffer.byteLength(body).toString(8).padStart(11, "0") + "\0", 124);
  header.write(type, 156);
  return Buffer.concat([header, Buffer.from(body), Buffer.alloc((512 - Buffer.byteLength(body) % 512) % 512)]);
}
const pack = (...files) => gzipSync(Buffer.concat([...files, Buffer.alloc(1024)]));
const integrity = bytes => "sha512-" + createHash("sha512").update(bytes).digest("base64");
const bytes = pack(tarFile("package/lib/index.js", "export default 42;"), tarFile("../../ignored", "bad"));
assert.equal(archiveFiles(bytes, integrity(bytes), ["package/lib/index.js"])["package/lib/index.js"].toString(), "export default 42;");
assert.throws(() => archiveFiles(Buffer.concat([bytes, Buffer.from("x")]), integrity(bytes), []), /integrity/);
assert.throws(() => archiveFiles(bytes, integrity(bytes), ["missing"]), /Missing/);
const duplicate = pack(tarFile("x", "first"), tarFile("x", "second"));
assert.throws(() => archiveFiles(duplicate, integrity(duplicate), ["x"]), /Duplicate/);
const symlink = pack(tarFile("x", "ignored", "2"));
assert.throws(() => archiveFiles(symlink, integrity(symlink), ["x"]), /Missing/);
const truncated = gzipSync(tarFile("x", "body").subarray(0, 514));
assert.throws(() => archiveFiles(truncated, integrity(truncated), ["x"]), /Truncated/);
console.log("RC compatibility: matrix coverage, selection guards and source archive integrity passed");

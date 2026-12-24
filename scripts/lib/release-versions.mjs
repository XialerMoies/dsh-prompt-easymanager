import { readFileSync } from "node:fs";

export const DSH_RC_VERSIONS = Object.freeze(JSON.parse(readFileSync(new URL("../dsh-rc-versions.json", import.meta.url), "utf8")));

// CI shards the same mandatory list; a typo must never silently skip acceptance.
export function releaseVersions(selected = "") {
  if (!selected) return [...DSH_RC_VERSIONS];
  if (!DSH_RC_VERSIONS.includes(selected)) throw new Error("不在 DSH RC 验收矩阵中：" + selected);
  return [selected];
}

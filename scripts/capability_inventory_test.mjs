import assert from "node:assert/strict";
import { capabilityInventory } from "./lib/capabilities/inventory.mjs";
const modern = { assemble() {}, refreshContext() {} };
const make = args => capabilityInventory({ systemPrompt: modern, version: "0.3.0-rc.2", ...args });
const find = (data, id) => data.items.find(item => item.id === id);
const data = make();
assert.equal(find(data, 'host-patch').support, 'supported', '当前新版有独立补丁适配');
for (const version of ['0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5', '0.4.0-rc.1']) {
  assert.equal(find(make({version}), 'host-patch').support, 'supported', version + ' 有独立补丁验收');
}
assert.equal(find(make({version:'0.3.0-rc.6'}), 'host-patch').support, 'unknown', '后续RC保留待确认');
assert.equal(data.hostVersion, "0.3.0-rc.2");
assert.equal(data.items.length, 10);
assert.equal(find(data, "tool-text").support, "legacy-only");
assert.equal(find(data, "context-policy").verification, "recorded");
assert.match(find(data, "context-policy").evidence, /请求收到补充说明/);
assert.equal(find(data, "guard").support, "supported", "精确版本有独立验证，入口关闭不等于接口未知");
assert.equal(find(data, "guard").runtime, "not-loaded", "支持与当前加载分开");
assert.equal(find(data, "guard").verificationScope, "fixed-response", "单项测试不冒充真实模型效果");
assert.deepEqual(find(data, "guard").checks, ["scripts/guard_test.mjs", "scripts/capability_probe_test.mjs", "scripts/capability_lifecycle_test.mjs"]);
assert.equal(find(make({ version: "9.9.9" }), "guard").support, "unknown", "未核验版本不能继承已知版本记录");
const conflict = make({ rows: [{ features: [{ id: "approval", status: "conflict", reason: "purge changed approval" }, { id: "guard", status: "active" }] }] });
assert.deepEqual(find(conflict, "approval").conflicts, ["purge changed approval"]);
assert.equal(find(conflict, "guard").support, "supported");
assert.deepEqual(find(conflict, "presets").conflicts, [], "审批冲突不污染提示词功能");
const old = make({ systemPrompt: { assemble() {} }, version: "0.2.0-rc.2" });
assert.equal(find(old, "tool-text").support, "supported");
assert.equal(find(old, "tool-text").verification, "recorded");
const unknown = make({ systemPrompt: null, version: "9.9.9" });
const adapted = make({ systemPrompt: { ...modern, tools() {}, context() {}, layers: { merge() {} } } });
assert.equal(find(adapted, "tool-text").support, "legacy-only");
assert.equal(find(adapted, "context-policy").support, "supported");
assert.equal(find(unknown, "presets").support, "unknown");
assert.equal(find(unknown, "presets").verification, "unverified");
assert.equal(find(unknown, "guard").verification, "unverified");
assert.match(find(data, "request-evidence").boundary, /不冒充/);
console.log("能力清单：14 assertions passed（版本、接口、证据与单项冲突）");

assert.equal(find(make({version:"0.4.0-rc.2"}), "host-patch").support, "unknown");
for (const version of ["0.4.0-rc.2", "0.4.1-alpha.1"]) {
  const inventory = make({ version });
  assert.equal(find(inventory, "presets").verification, "recorded", "新版核心已实测");
  assert.equal(find(inventory, "host-patch").verification, "unverified", "核心通过不扩展补丁保证");
  assert.equal(find(inventory, "approval").verification, "unverified", "核心通过不扩展审批保证");
}

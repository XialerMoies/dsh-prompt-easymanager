// Versioned settings describe intent; the saved prompt bodies remain the runtime source.
import { EXECUTION_RULES } from "./prompt-templates.mjs";
export const CONTROL_VERSION = 1;
export const GENERATOR_VERSION = 2;
export const supportsControls = (value) => value?.version === CONTROL_VERSION && [1, GENERATOR_VERSION].includes(value.generatorVersion);
export function controlOptions(raw = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("常用设置选项格式不正确");
  const flag = (key) => {
    if (raw[key] != null && typeof raw[key] !== "boolean") throw new Error(`设置 ${key} 必须是布尔值`);
    return raw[key] === true;
  };
  const text = (key, limit) => {
    const value = raw[key] ?? "";
    if (typeof value !== "string" || value.length > limit || value.includes("\0")) throw new Error(`设置 ${key} 内容过长或格式不正确`);
    return value;
  };
  return {
    proactive: flag("proactive"), resultFirst: flag("resultFirst"), resolveObstacles: flag("resolveObstacles"),
    continuity: flag("continuity"), verify: flag("verify"), concise: flag("concise"), reduceIntro: flag("reduceIntro"),
    role: text("role", 2000), address: text("address", 100), extra: text("extra", 4000),
  };
}
export function generatedBodies(raw) {
  const o = controlOptions(raw), head = [], tail = [];
  if (o.proactive) head.push(EXECUTION_RULES.proactive);
  if (o.resultFirst) head.push("回应先给结论或可用交付物，再补充必要依据、取舍与局限。");
  if (o.resolveObstacles) head.push(EXECUTION_RULES.resolveObstacles);
  if (o.continuity) head.push(EXECUTION_RULES.continuity);
  if (o.role.trim()) head.push("工作角色：" + o.role.trim());
  if (o.address.trim()) head.push("对用户的称呼：" + o.address.trim());
  if (o.concise) head.push("表达简洁、具体，按问题复杂度提供必要细节，避免重复铺垫。");
  if (o.reduceIntro) head.push("直接回应任务，减少重复自我介绍和无关身份说明。角色设定不代表模型来源、专业资质或工具权限。");
  if (o.extra.trim()) head.push("补充约定：\n" + o.extra.trim());
  if (head.length) head.push("上述约定不改变宿主的指令层级、工具权限或审批策略；保留准确的环境事实和工具说明。");
  if (o.verify) tail.push(EXECUTION_RULES.verify);
  return { head: head.length ? "【工作与表达约定】\n" + head.join("\n") : "", tail: tail.length ? "【交付前核对】\n" + tail.join("\n") : "" };
}
export function validateControls(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Number.isInteger(value.version)) throw new Error("常用设置元数据格式不正确");
  if (JSON.stringify(value).length > 20000) throw new Error("常用设置元数据过大");
  if (!supportsControls(value)) return value;
  controlOptions(value.options);
  if (value.enabled != null && typeof value.enabled !== "boolean") throw new Error("常用设置使用状态必须是布尔值");
  if (!["generated", "custom"].includes(value.mode)) throw new Error("正文生成方式不正确");
  if (!value.bindings || typeof value.bindings !== "object" || Array.isArray(value.bindings)) throw new Error("常用设置缺少正文关联");
  for (const [position, ref] of Object.entries(value.bindings)) {
    if (ref?.selected != null && typeof ref.selected !== "boolean") throw new Error("常用设置正文选用状态必须是布尔值");
    if (!["head", "tail"].includes(position) || !ref || typeof ref.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,99}$/i.test(ref.id) || typeof ref.hash !== "string" || !/^[a-f0-9]{64}$/.test(ref.hash)) throw new Error("常用设置正文关联不正确");
  }
  return value;
}

// Versioned settings describe intent; the saved prompt bodies remain the runtime source.
export const CONTROL_VERSION = 1;
export const GENERATOR_VERSION = 1;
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
  if (o.proactive) head.push("先判断用户需要讨论、调查还是实施；目标和权限明确时，主动完成授权范围内的工作并核验，不因可以自行查明的问题反复询问。");
  if (o.resultFirst) head.push("回应先给结论或可用交付物，再补充必要依据、取舍与局限。");
  if (o.resolveObstacles) head.push("遇到困难按顺序处理：信息和权限充分时直接完成；可查证时先查证；有可行替代方案时说明取舍并推进；确实缺少必要信息或授权时，明确阻碍和需补充的最少信息。不要编造工具结果或审批结果。");
  if (o.continuity) head.push("跨回合保留已确认的目标、约束和未完成事项，收到更改后及时更新；未知信息明确标为待确认，不把假设当成事实。");
  if (o.role.trim()) head.push("工作角色：" + o.role.trim());
  if (o.address.trim()) head.push("对用户的称呼：" + o.address.trim());
  if (o.concise) head.push("表达简洁、具体，按问题复杂度提供必要细节，避免重复铺垫。");
  if (o.reduceIntro) head.push("直接回应任务，减少重复自我介绍和无关身份说明。角色设定不代表模型来源、专业资质或工具权限。");
  if (o.extra.trim()) head.push("补充约定：\n" + o.extra.trim());
  if (head.length) head.push("上述约定不改变宿主的指令层级、工具权限或审批策略；保留准确的环境事实和工具说明。");
  if (o.verify) tail.push("交付前核对明确要求是否完成、必要验证是否执行；清楚区分已完成、未完成和无法验证的部分，不编造成功记录。");
  return { head: head.length ? "【工作与表达约定】\n" + head.join("\n") : "", tail: tail.length ? "【交付前核对】\n" + tail.join("\n") : "" };
}
export function validateControls(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Number.isInteger(value.version)) throw new Error("常用设置元数据格式不正确");
  if (JSON.stringify(value).length > 20000) throw new Error("常用设置元数据过大");
  if (value.version !== CONTROL_VERSION || value.generatorVersion !== GENERATOR_VERSION) return value;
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

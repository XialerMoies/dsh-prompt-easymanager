// 行契约：EM 拆包之后，每个能力都必须是 cordis.patch.yml 里能插入的一行。
//
// 这条约束来自 DSH 的架构事实（Cordis：万物皆插件）：
//   · profile 的组合单位是「行」，不是插件内部的状态位；
//   · 行带一维 `plane`：**带 inject 的行是宿主平面** —— 注入在任何会话存在之前就解析完，
//     所以宿主平面的行**无法按会话组合**，只能靠行自己看事件里的 agent 去分流；
//   · 行 id 是公共契约：别的 bundle 可以 `- id: <你的 id>` + `disabled: true` 把你关掉
//     （dsh-purge 的 cordis.patch.yml 就这么关过 dsh-redteam-mode 的五条行）。
//
// 所以：能力 = 行；按会话 = 行内部按 agent 过滤；默认关 = 行上 disabled: true。
//
// ⚠️ client 半**不是**一行：它由 package.json 的 `dsh.client` 挂载（platform: web），
//    走的是 client 插件通道，不是 profile 的插件行。多插一行没有意义还会重复加载。

/** 平面的判定规则：显式 plane 优先，其次看 inject（照抄宿主自己的口径）。 */
export function planeOf(row) {
  if (row?.plane === "host" || row?.plane === "agent" || row?.plane === "client") return row.plane;
  return Array.isArray(row?.inject) && row.inject.length > 0 ? "host" : "agent";
}

/** EM 的行清单。id 一旦发布就不要改 —— 它是别人 disable 你的抓手。 */
export const ROWS = [
  {
    id: "dsh-prompt-easymanager",
    name: "dsh-prompt-easymanager",
    // 行上不重复声明 inject：index.js 自己已经 `export const inject`，那才是权威。
    // 两处都写，迟早说法不一致（一处改了另一处没改），而宿主只看模块导出的那份。
    inject: [],
    plane: "host",
    defaultDisabled: false,
    writesHost: false,
    note: "核心行：提示词库、预设、8 条路由、逐会话注入。",
  },
  {
    id: "dsh-prompt-easymanager-capabilities",
    name: "dsh-prompt-easymanager/capabilities",
    // 不写 inject: [approval] —— 硬等待会让没有 approval 服务的 profile 连 guard 一起停。
    // 代码里用 ctx.inject 软依赖，缺服务只少 ②，③ 照常。
    inject: [],
    plane: "host",
    defaultDisabled: true,
    writesHost: false,
    note: "L2 宿主平面钩子集合（拒答续跑 ③ + 审批自动放行 ②）。默认关；开启后按 agent 会话分流。",
  },
  {
    id: "dsh-prompt-easymanager-strong",
    name: "dsh-prompt-easymanager/strong",
    inject: [],
    plane: "host",
    defaultDisabled: true,
    writesHost: true,
    note: "L3/L4 强模式：宿主 config 覆盖与宿主补丁。会写 <pluginsRoot>，所以必须默认关、独立声明。",
  },
];

/** 校验行表：id 唯一、名字带包前缀、默认关的行必须能解释原因、写宿主必须默认关。 */
export function validateRows(rows = ROWS) {
  const problems = [];
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id) {
      problems.push("存在没有 id 的行");
      continue;
    }
    if (seen.has(row.id)) problems.push(`重复的行 id：${row.id}`);
    seen.add(row.id);
    if (typeof row.name !== "string" || !row.name.startsWith("dsh-prompt-easymanager")) {
      problems.push(`${row.id}: name 必须以包名开头（实际 ${row.name}）`);
    }
    if (planeOf(row) === "host" && (!Array.isArray(row.inject) || row.inject.length === 0) && !row.note) {
      problems.push(`${row.id}: 宿主行没有 inject 时必须写明为什么（激活时机依赖它）`);
    }
    if (row.defaultDisabled === true && !row.note) {
      problems.push(`${row.id}: 默认关的行必须写清为什么`);
    }
    if (row.writesHost === true && row.defaultDisabled !== true) {
      problems.push(`${row.id}: 会写宿主的行必须默认关`);
    }
  }
  return { ok: problems.length === 0, problems };
}

/** 渲染成 bundle patch 片段；cordis.patch.yml 必须以它为准。 */
export function renderRows(rows = ROWS) {
  const lines = [];
  for (const row of rows) {
    lines.push(`    - id: ${row.id}`);
    lines.push(`      name: '${row.name}'`);
    if (Array.isArray(row.inject) && row.inject.length > 0) {
      lines.push(`      inject: [${row.inject.join(", ")}]`);
    }
    if (row.defaultDisabled === true) lines.push("      disabled: true");
  }
  return ["- insert:", ...lines].join("\n") + "\n";
}

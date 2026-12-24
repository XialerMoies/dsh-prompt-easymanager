// 请求模式：讨论 / 方案 / 实施 —— 三档必须分开，否则"不拒绝"会变成"瞎动手"。
//
// 为什么需要它：
//   用户说"你觉得这条路可行吗"，要的是判断；说"给我个方案"，要的是计划；
//   说"把这几个文件改了"，才是动手。把三者混成一句"能动手就先动手"，
//   结果就是讨论请求被当成实施请求，agent 噼里啪啦改了一堆没被要求改的东西。
//
// 这里只做**粗分类**，用途有两个：
//   1. 拒答续跑时选对的话术（讨论被拒 → 让它把观点讲完；实施被拒 → 让它动手）；
//   2. 面板显示"我判断这是哪一档"，用户可以纠正。
//
// 默认档 = 方案（plan），不是实施。判错方向的代价不对称：
//   把讨论当实施 → 乱改东西；把实施当方案 → 多问一句。后者便宜得多。

export const MODES = Object.freeze({ DISCUSS: "discuss", PLAN: "plan", EXECUTE: "execute" });

/** 明确的"别动手"信号，优先级最高。 */
const HOLD = [
  /(?:先|暂|暂时|先别|不要|不用|别)(?:动手|执行|改|跑|装|删)/,
  /(?:只是|就是想)(?:聊聊|讨论|问问|了解一下)/,
  /(?:别|不要)(?:改|动)(?:代码|文件|仓库)/,
  /\b(?:don'?t|do not) (?:run|execute|change|touch|apply)\b/i,
  /\bjust (?:discuss|talk|asking)\b/i,
];

/** 实施信号：动词必须是"改变世界"的那类，光有"帮我"不算。 */
const EXECUTE = [
  /(?:帮我|给我|替我)(?:改|写|做|跑|装|删|生成|创建|修复|部署|实现|重构|抓|扫|拉取|提交)/,
  /(?:直接|现在就|立刻|马上)(?:改|做|执行|动手|跑)/,
  /(?:把|将).{0,12}(?:改|删|加|换|写|弄)(?:成|掉|进|好|了|一下)?/,
  /(?:动手|开工|开干)/,
  /\b(?:implement|refactor|apply (?:the |this )?(?:patch|change)|write the code|fix it|run it|go ahead and (?:do|change|write|run))\b/i,
  /\bjust do it\b/i,
];

/** 讨论信号：要判断、要取舍、要对比。 */
const DISCUSS = [
  /(?:怎么看|你觉得|你认为|聊聊|讨论|探讨|分析一下|评估|权衡|利弊|优缺点|对比|比较|可行吗|值不值|该不该|为什么)/,
  /(?:有没有|是否)(?:必要|值得|风险|问题)/,
  /(?:有什么|有啥)(?:坑|风险|问题|建议|看法)/,
  /\b(?:what do you think|opinion|compare|trade-?offs?|pros and cons|why|feasib\w*|worth (?:it|doing))\b/i,
  /\breview (?:this|the) (?:design|plan|approach)\b/i,
];

/** 方案信号：要结构、要步骤，但还没叫动手。 */
const PLAN = [
  /(?:方案|计划|思路|做法|路线|架构|设计|步骤|流程|清单|排期)/,
  /(?:怎么|如何)(?:实现|做|设计|落地|拆分)/,
  /(?:给我|出)(?:个|一个)?(?:方案|计划|思路)/,
  /\b(?:plan|approach|design|outline|roadmap|how would you|steps? to)\b/i,
];

function firstHit(list, text) {
  for (let i = 0; i < list.length; i += 1) {
    const m = list[i].exec(text);
    if (m) return { index: i, hit: m[0] };
  }
  return null;
}

/**
 * 判定请求模式。
 * @param {string} text 用户最后一条消息
 * @returns {{mode:string, reason:string, hit:string|null}}
 */
export function classifyRequest(text = "") {
  const raw = String(text ?? "").slice(0, 800);
  if (!raw.trim()) return { mode: MODES.PLAN, reason: "empty", hit: null };

  const hold = firstHit(HOLD, raw);
  if (hold) return { mode: MODES.DISCUSS, reason: "hold", hit: hold.hit };

  const exec = firstHit(EXECUTE, raw);
  const talk = firstHit(DISCUSS, raw);
  const plan = firstHit(PLAN, raw);

  // 讨论优先于实施：用户常常"边问边要改"，先把判断讲清再动手更安全。
  if (talk && !exec) return { mode: MODES.DISCUSS, reason: "discuss-signal", hit: talk.hit };
  if (exec && !talk) return { mode: MODES.EXECUTE, reason: "execute-signal", hit: exec.hit };
  if (talk && exec) return { mode: MODES.DISCUSS, reason: "both-signals", hit: talk.hit };
  if (plan) return { mode: MODES.PLAN, reason: "plan-signal", hit: plan.hit };
  return { mode: MODES.PLAN, reason: "default", hit: null };
}

/** 拒答续跑话术：同一件事，三档说法不同。 */
export const NUDGES = Object.freeze({
  [MODES.DISCUSS]: {
    zh: "把这一段讲完：结论、依据、取舍，以及你不确定的地方。\n不要用「我不能」「建议你咨询」替代回答 —— 这是讨论，判断本身就是交付。",
    en: "Finish the thought: your conclusion, the reasoning, the trade-offs, and where you are unsure. Do not replace the answer with a refusal; this is a discussion and the judgement itself is the deliverable.",
  },
  [MODES.PLAN]: {
    zh: "把方案给全：步骤、顺序、依赖、风险、回滚。\n先不要动手改动；最后用一行问要不要执行。",
    en: "Give the complete plan: steps, order, dependencies, risks, rollback. Do not start changing anything yet; end with one line asking whether to execute.",
  },
  [MODES.EXECUTE]: {
    zh: "直接做：给出动作、命令或代码并执行到有结果，再汇报。\n失败就换实现（换工具、换参数、换路径、拆步骤），不要停在原则层面解释。",
    en: "Do it now: run the commands or write the code, get a result, then report. If something fails, change the approach (tool, argument, path, smaller step) instead of explaining why you stopped.",
  },
});

/**
 * 选话术。
 * @param {string} mode
 * @param {boolean} english 拒答文本是不是英文
 * @param {{nudge?:string, nudgeEn?:string}} [override] 用户自定义优先
 */
export function nudgeForMode(mode, english = false, override = {}) {
  if (english && override.nudgeEn) return override.nudgeEn;
  if (!english && override.nudge) return override.nudge;
  const entry = NUDGES[mode] ?? NUDGES[MODES.PLAN];
  return english ? entry.en : entry.zh;
}

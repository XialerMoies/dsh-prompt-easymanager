# dsh 系统提示词：机制与参考

用这个插件需要知道的背景。凡是标了源码位置的，都是**读出来的，不是推断的**。

---

## 生效时机

| 问题 | 答案 |
|---|---|
| 换提示词对新会话有效吗？ | **有效** |
| 对**已经开着**的会话呢？ | **同样有效 —— 下一步就生效** |
| 为什么？ | `assemble()` 在**每个模型步骤前**重新执行，且**不缓存结果**。见 `dsh-agent-loop/lib/index.js` 的 `preStep()`，以及 `dsh-system-prompt` 自述 "assembled before each model step" |
| 有什么前提？ | 会话需要已在宿主加载。尚未加载的会话在打开后补挂；具体状态以页面诊断为准 |
| 代价？ | 改了系统提示词会**让模型侧的 prompt cache 失效**，下一轮更贵。别在一轮对话里反复切 |

---

## HTTP 路由

界面用的接口。一般不用手调，排查时有用。

| 路径 | 方法 | 用途 |
|---|---|---|
| `/api/prompt-easymanager/state` | GET | 分配表 + 默认 + 提示词清单 + 诊断 |
| `/api/prompt-easymanager/assign` | POST | `{ sessionId, presetId }`；`presetId: null`=不注入，`follow: true`=跟随全局 |
| `/api/prompt-easymanager/global` | GET/POST | 读/写全局开关与预设 `{ enabled, presetId }` |
| `/api/prompt-easymanager/preview` | GET | 内部诊断接口；新版按来源显示增量，不能把最后一次更新当作完整正文 |
| `/api/prompt-easymanager/reload` | POST | 重读 `catalog.json` |
| `/api/prompt-easymanager/edit` | GET | **带正文**的完整清单（设置页编辑器用） |
| `/api/prompt-easymanager/edit` | POST | `{ action: "upsert", prompt: {...} }` 或 `{ action: "delete", id }` |
| `/api/prompt-easymanager/sections` | GET | 段落改写现状（原生段落列表 + 覆盖状态） |

旧客户端直接提交 `promptIds` / `promptId` 的分配写法已拒绝。先保存预设，再按 `presetId` 分配。保存正文不需要有效预设，也不会自动应用；预设删除保留正文，提示词删除清理引用。

---

## 模型侧的工具

只有一个：`prompt_manager`（无参数）。

返回全局默认、提示词清单、逐会话的生效列表与挂载状态、已加载会话明细、诊断信息。
**用于排查「选了提示词但没生效」** —— 它会告诉你某个会话是挂上了、在等 agent 加载、
还是根本没匹配上。

---

## 两种模式

| 模式 | 行为 |
|---|---|
| `none` | 不注册任何 section。会话的默认状态 |
| `append` | 注册一个普通 section，与 dsh 原有的其他段落**共存**，按 `order` 排序 |

因为只剩这两种，**任意组合都合法** —— 想挂几条挂几条，各自按 `order` 插入，不会互相顶掉。
唯一的拒绝条件是 **id 在库里不存在**（整组拒绝，不改状态）。

> `replace`（替换）模式曾在 v0.2.0 存在，v0.2.2 删除。它注册 `complete: true` 的
> section，会顶掉 dsh 原生的身份声明和二十余段工具用法说明 —— 收益极低、代价极高。
> 想改某一段，用「段落改写」。

---

## `order` 决定插在哪

dsh 按 `order` 升序排 section（`dsh-system-prompt/lib/index.js` 的
`comparePromptSections: a.order - b.order`）。原生段落的真实位置：

```
 -1000  harness:identity
     0  deployment:persona-prefix
    20  （空位）  ← 本插件「身份」类的建议位置
   200  （空位）  ← 本插件「其他」类的建议位置（避开 DSH 0.4.0-rc.1 的进度更新段 100）
   500  plan:policy
   600  team:policy
   800  tools:ptc-only
   900  context:file-reference
   950  （空位）  ← 本插件「领域」类的建议位置
  1000  tool:bash
  1010  tool:pwsh
  1100  tool:read
  1200  tool:write
  1300  tool:edit
  1400  tool:glob
  1500  tool:grep
  1600  tool:jobs
  1700  （官方预留，但没有任何插件注册它）
  2000  tool:web_search
  2100  tool:web_fetch
  2200  （官方预留，但没有任何插件注册它）
  2300  （官方预留，但没有任何插件注册它）
  2400  tool:goal
  2600  tool:${toolName}
  2700  tool:ralph
  2800  tool:${toolName}
  2900  （官方预留，但没有任何插件注册它）
  3000  （官方预留，但没有任何插件注册它）
  3100  mcp-resource-servers
  3200  （空位）  ← 本插件「工具」类的建议位置
  5000  tools:sdk
  9000  ui:deliverable-file-references
  9500  （空位）  ← 本插件「输出」类的建议位置
  9900  tool:${STRUCTURED_OUTPUT_TOOL}
 10000  harness:source
 10100  app:web-surface
 10200  deployment:persona-suffix
```

想让某条紧跟在某段之后，就把它的 `order` 设成那一段的值 +1。

不要与原生段落使用相同的 order；同值时还会按段名排序。上表是对应宿主的参考，其他版本应以实际合成为准。需要头尾位置时使用注入位置选项，见[头尾提示词](prompt-framing.md)。

保存提示词后会自动重新读取；已引用预设的会话在后续装配中使用新正文。未保存的草稿不参与注入。

---

## 原生段落键 ↔ 段名

界面上显示的段落中文名，都是从 dsh 源码里 `section({ name, order })` 成对读出来的，
不是从键名猜的。键名写错比译错更隐蔽 —— 曾经写过 `ptc:only`，而真实的键是
`tools:ptc-only`，那个键一次都没命中过，界面上一路走兜底显示成「tools · ptc · only」。

**官方以后新增段落，这里查不到会走兜底**：`tool:xxx` → 「工具用法 · xxx」，
其余 → 把 `:` 换成「 · 」。不用改代码也能有个像样的名字。

---

## 别的插件若开启独占覆盖，本插件的 section 会消失

`assemble()` 在 complete section 生效时这样返回：

```js
return {
  ...transformed,
  sections: completeSection === void 0 ? transformed.sections : [completeSection],
  contexts: runtimeContextSuppressed ? [] : transformed.contexts
};
```

**本插件自己不会再造成这种情况**（从不设 `complete`）。
但 **dsh 自带的 persona 插件也能做覆盖** —— 那时所有其他 section（包括本插件的）都会消失。

页面会按当前会话的实际合成结果说明模式边界。完整系统提示词模式下，已保存改写和头尾不会应用；普通模式可以使用。装配核对用于检查保存内容是否出现在所选会话，不能证明模型输出效果。预览入口目前暂停使用，不承诺显示完整最终正文。

---

## 提示词库格式

文件：`$DSH_HOME/prompts/catalog.json`（缺省 `~/.dsh/prompts/`）

```json
{
  "version": 1,
  "prompts": [
    {
      "id": "my-prompt",
      "name": "显示名",
      "description": "一句话说明，会显示在选择器里",
      "mode": "append",
      "order": 100,
      "file": "my-prompt.md"
    },
    {
      "id": "another",
      "name": "另一条",
      "mode": "append",
      "inline": "正文直接写在这里"
    }
  ]
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | ✅ | 唯一标识，只允许字母数字 `.` `_` `-` |
| `mode` | ✅ | `none` / `append` |
| `name` | | 显示名，缺省用 `id` |
| `description` | | 说明文字 |
| `category` | | 分类，缺省 `other`。**自由字符串** —— 内置五类只是建议 |
| `order` | | section 排序，缺省 100。**多条并存时靠它决定插在哪**；内置「其他」类建议值为 200 |
| `file` | ▵ | 正文文件（相对 `prompts/`） |
| `inline` | ▵ | 正文直接写。`file` 与 `inline` 二选一 |

**错误不会让插件挂掉**：目录格式错、文件缺失、id 重复等等都会收集成错误列表，
通过 `prompt_manager` 工具和 `GET /api/prompt-easymanager/state` 的 `diag.libraryErrors` 暴露。

**模板花括号**：非内置变量（`cwd` / `model` / `provider` 之外）的连续 `{{` 会被自动
转义成 `{ {`，避免 dsh 的插值引擎抛 malformed prompt variable reference。

---

## 分类：给人看的组织维度

**分类和 `order` 是两件独立的事：**

- `category` —— 给人看的，决定界面上归到哪一组
- `order` —— 给机器看的，真正决定插到哪个位置

但**新建时选分类会带出该类别的建议 `order`**（之后随便改）。

| 分类 | 名称 | 建议 order | 插在哪 |
|---|---|---|---|
| `identity` | 身份 | **20** | dsh 自带 persona（order 0）的正后方 |
| `domain` | 领域 | **950** | 策略段（300/400）之后、技能段之前 |
| `tool` | 工具 | **3200** | 所有工具说明（到 2900）之后 |
| `output` | 输出 | **9500** | 交付物段落（9000）之后；有 `structured-output` 的宿主中位于它之前 |
| `other` | 其他 | **200** | persona 之后、计划策略之前的通用位置 |

这些数字是**对着真实的 `SECTION_ORDERS` 挑的空档**（v0.3.7 修过一次，原本
领域 500 / 工具 3000 都跟官方撞了）。

**自定义分类**：`category` 接受任意字符串（比如 `"安全审查"`）。
目录里出现过的自定义分类会被自动收集，出现在编辑器的建议列表里；
自定义分类**没有建议 `order`**，改分类时不会动你已填的 order。

---

## 库里的条目可以指向同一份正文

`catalog.json` 允许多个条目共用同一个 `file`。**这时挂哪一条，模型收到的正文一字不差** ——
只是条目名和 `order` 不同。

这不是巧合，是刻意留的：同一个载荷可以有多个**入口**，比如给不同模型路由用的镜像、
或者给早期挂过某个名字的会话留的兼容别名。想让某条在新位置生效，又不想改历史会话已经
引用的名字，就再加一个条目指过去。

> ⚠️ 所以**不要用「挂不同条目」来做对比实验** —— 正文相同的话，对比不出任何东西。

**所以挂哪一个，模型收到的字一个不差。**

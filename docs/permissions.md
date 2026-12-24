# 权限、依赖与失败边界

本文说明当前实现的访问范围和验证依据。机器可读声明在 `package.json` 的 `dsh.capabilities` 与 `dsh.compatibility`；附加说明字段不会代替运行时检查，也不会缩小商城按整个包审核的权限范围。

## 兼容范围

```json
"engines": {
  "node": "^22.19.0 || >=24.0.0",
  "dsh": ">=0.1.7-rc.2 <0.2.0-0 || >=0.2.0-rc.1 <0.2.1-0 || >=0.2.1-alpha.1 <0.3.0-0 || 0.3.0-rc.2"
}
```

上面的范围是手抄摘录，以 `package.json` 为准。`engines` 表示允许安装的范围，不表示其中每个版本、每项可选增强都经过相同程度的实测。

| DSH 版本 | 核心提示词管理的依据 | 新增行为增强与宿主补丁 |
|---|---|---|
| `0.1.7-rc.2` | 既有真实 Profile 安装、启动和使用记录 | 未完成当前增强流程的独立实测 |
| `0.2.0-rc.1` | 两个提示词核心包与已验证版本相同 | 未完成当前增强流程的独立实测 |
| `0.2.0-rc.2` | 既有 Profile 使用记录；当前官方核心包的真实服务测试 | 已验证续跑、动态开关、能力生命周期、自检、补丁应用与恢复 |
| `0.2.1-alpha.1` | 两个提示词核心包一致，且有隔离安装和启动记录 | 未完成当前增强流程的独立实测 |
| `0.3.0-rc.2` | 官方完整依赖下验证普通提示词、改写、头尾排序与撤回、组合导入及删除 | 验证续跑、审批开关和原生入口管理；工具描述和审批 context 调整暂不支持，新版源码补丁未验收 |

`dshReleases` 使用商城支持的 `compatible`、`incompatible`、`unknown`，这里的兼容依据针对核心提示词管理；`featureCompatibility` 单独列出可选能力的证据。未验证的能力不据此承诺兼容其他版本。

此前从 npm 包复核了上表前四个版本：`dsh-system-prompt/lib/index.js` 均为 17,395 字节、SHA-256 前 16 位 `FF422AFAC6BA85F8`；`dsh-agent-instructions/lib/index.js` 均为 53,316 字节、`E15B1A6340EA1CB7`。这只能证明这两个文件相同，不能推导审批、AgentLoop、Loader 或沙箱实现也相同。

人设诊断依据宿主已加载的作用域和实际合成结果，不扫描预设 YAML，也不使用可能过时的创建 header。禁用行、禁用分组和未加载插件不算生效人设；宿主缺少检查接口时报告未知。

## 运行时依赖

包没有额外的 `dependencies` 或 `peerDependencies`。后端使用 Node 内置模块和 DSH 的服务；前端使用 DSH 提供的 React、组件与样式。测试和开发工具不进入发行包。

## 入口与能力

| 入口 | 默认状态 | 行为 |
|---|---|---|
| `dsh-prompt-easymanager` | 开启 | 提示词库、预设、导入导出、按会话注入和段落改写；读取增强及补丁状态 |
| `dsh-prompt-easymanager-capabilities` | 关闭 | 拒答续跑与审批处理；按会话豁免，运行时读取相关数据开关 |
| `dsh-prompt-easymanager-strong` | 关闭 | 强模式自检，以及显式请求的宿主补丁应用和回滚 |

数据开关、续跑上限和会话豁免在保存后的下一次装配或判断时生效。页面入口启停委托 DSH 的 pluginManager 保存 Profile patch 并尝试热加载；宿主返回需要重启时不会声称已经生效。仅允许本包的行为增强和强模式两个入口，不能操作其他插件或关闭核心入口。强模式未加载时，补丁写入和回滚路由返回 403，磁盘上的历史加载记录不能授权操作。

页面分别显示宿主已读取配置中的开关、当前进程的加载情况和具体功能检查。配置已开但未加载、配置已关但进程仍在运行时，显示“等待加载或重启”；接口不可用或入口重复时，配置显示“未知”。对于 Loader 暴露了已读取原文的配置文件，只读比较它与磁盘内容，发现变更时提示重新加载或重启。入口写入则由宿主原生服务负责，和此只读检查分开。没有暴露原文的其他叠加配置不在这个磁盘比对范围内；页面不会把当前配置树冒充磁盘最新值，不猜测新文件里的开关值。原生启停服务会按宿主自身规则重新装配配置，本插件不自行执行导入内容或用户提供的配置字符串。

purge 影响按功能显示：审批决策冲突不代表个人提示词编辑或续跑全部失效；提示词源码被修改时只能提示合成效果待核对。源码没有已知标记也不证明一定是官方原始文件。

头尾正文来自个人提示词库，由预设勾选控制；模板确认创建前只做预览，创建后不自动启用。普通模式每次装配时增加头尾，完整提示词模式或模式未知时不额外注入，不修改宿主以抢占位置。带常用设置的 Markdown 使用格式 4；没有常用设置时含头尾使用格式 3，旧格式 1、2 仍可读取；用法与边界见 [头尾提示词与模板](prompt-framing.md)。头尾完整流程实测 DSH 0.2.0-rc.2、0.3.0-rc.2，其他列出版本不从核心兼容性直接推断。新版使用有归属的固定段落，关闭后发出空正文撤回，卸载后由宿主提交来源退役通知；已进入会话历史的正文不会被物理删除。

独立的 `strong.patch.yml` 是宿主配置 overlay。关闭强模式入口不会自动移除 overlay，也不会撤销已经写入的源码补丁。只加载强模式入口不会自动写宿主文件。

## 文件访问

`$DSH_HOME` 默认为 `~/.dsh`。表中的“读写”包括保存时生成、替换和清理自己的临时文件。

| 路径或来源 | 访问方式与用途 |
|---|---|
| `$DSH_HOME/dsh-prompt-easymanager-state.json` | 读写预设、会话选择、共享改写和能力数据 |
| `$DSH_HOME/prompts/*.dpe-recovery-*.bak`、`catalog.json.*.tmp` | 常规保存、删除的恢复备份与目录替换临时文件 |
| `$DSH_HOME/prompts/catalog.json`、`prompts/*.md` | 读写个人提示词元数据和正文 |
| `$DSH_HOME/dsh-prompt-easymanager-heartbeat.json` | 写加载诊断，清理自己的残留临时文件；不保存提示词正文 |
| `$DSH_HOME/dsh-prompt-easymanager-rows.json` | 读写加载历史；当前是否已加载由进程内状态决定 |
| `$DSH_HOME/dsh-prompt-manager-state.json` | 只读旧版本状态；下一次保存写入现行文件名，旧文件保留 |
| 插件旧安装目录中的 `prompts/` | 升级时只读并迁移到外部提示词库，原目录保留 |
| 进程入口、插件目录及其父级候选 `package.json` | 只读，用于定位 DSH 和核对版本；不扫描项目源码 |
| 宿主 Loader 已加载配置树对应的配置文件 | 只读比较磁盘与已加载内容，不解析、不执行、不修改配置 |
| `$DSH_PROFILE/cordis.patch.yml`、其临时文件和 `package.json.lock` | 仅显式入口操作时，由 DSH 原生服务加锁、写入与重载；不改安装包配置 |
| `$DSH_PROFILE/package.json`、`pnpm-workspace.yaml`、`compatibility.json` | 宿主管理服务核对配置时只读；本页面不安装、卸载或改动依赖 |
| `$DSH_PLUGINS_ROOT/dsh-user-approval/lib/index.js` | 只读，检查其他插件留下的审批接管标记 |
| `$DSH_PLUGINS_ROOT/dsh-sandbox/lib/index.js` | 只读规划；强模式加载且收到显式操作时才允许修改或回滚 |
| `$DSH_HOME/dsh-prompt-easymanager/backups/**`、`audit.jsonl` | 保存宿主原文件、校验清单和操作记录 |
| `$DSH_HOME/dsh-prompt-easymanager/import-recovery/**` | 导入事务的临时恢复资料；恢复失败时保留并显示路径 |
| 用户在浏览器中选中的 `.md` | 浏览器读取后交给本插件的 DSH 路由校验；不会按文件名去读取服务器上的任意路径 |
| 导出的 `.md` | 交给浏览器下载，保存位置由浏览器和用户决定 |

环境变量 `DSH_PROMPT_EASYMANAGER_CATALOG` 可显式指定提示词目录；`DSH_EM_PLUGINS_ROOT` 可显式指定用于诊断及补丁的宿主包目录。包级文件权限按最广能力声明为 `host-install-write`；`defaultScope`、只读路径和条件写入字段用于说明边界，实际写入仍受入口、目标和备份校验限制。

`$DSH_PROFILE` 指当前 DSH Profile 目录。入口写入和宿主源码写入是两种权限：前者只调用原生启停接口，后者仍要求 strong 入口和显式补丁操作。审批 context 只在后续装配中处理，不回写历史或工具结果；工具说明条件不满足时保持原样。用法见 [页面能力管理](capability-controls.md)。

这些数据、备份和导出文件可能含项目规则或提示词原文，分享前应自行检查。

个人提示词常规保存和删除前会在原文件旁生成 `*.dpe-recovery-*.bak`，目录通过 `catalog.json.*.tmp` 替换。正文、目录或引用清理失败时尝试恢复；恢复失败返回原文件与备份路径，需保留备份并核对，不能视为已撤销。成功时清理备份；进程中断后不承诺自动恢复。状态文件损坏时拒绝覆盖。以上文件均位于自己的数据目录，不扩大宿主修改权限。

## 网络、命令与凭据

- 运行时仅请求当前 DSH 服务的 `/api/prompt-easymanager/*` 路由，不连接其他外部服务。路由使用相对地址；远程打开 DSH 时，目标是该 DSH 服务，并不固定为浏览器本机的回环地址。
- 不启动子进程，不执行 shell 命令，不执行导入 Markdown、HTML 或代码块中的内容。
- 不读取、存储或传输模型密钥、账号凭据。token 计数指提示词规模估算。
- `test:dsh:clean` 是不随发行包提供的开发测试：它会下载官方 npm 包并启动验证子进程。这不属于插件运行时能力。

## 保存、补丁与恢复

个人提示词和系统改写正文独立保存。预设保存组合、tag 和可选的常用设置元数据，实际正文仍在提示词库：删除预设不删除正文；删除正文时清理对应引用。常用设置与变化正文通过可恢复事务一起保存；变化正文另存，不覆盖其他预设共用的原文。关闭选项不删除库中正文。未保存的勾选或编辑草稿不影响实际注入。导入不会自动选择预设或打开全局注入，完整说明见 [预设导入导出](preset-transfer.md)。

导入写入前保存相关正文、catalog 和状态文件的原始字节。失败时恢复旧文件并移除本次新增文件；若恢复也失败，保留 `import-recovery/<编号>/manifest.json` 和备份，明确报告“恢复未完成”。进程意外退出后可能仍需手动核对，不能把保留了恢复目录当成已经恢复成功。

宿主补丁在写入前记录原文件与补丁后文件的完整 SHA-256、宿主版本、安装目录和补丁定义。回滚前先核对全部目标；备份损坏或缺失、宿主升级、目标被其他插件修改、路径指向允许目录之外，都会拒绝覆盖。没有校验清单的旧备份也不会自动还原。

多文件操作中途失败会报告“部分完成”，保留备份供核对后重试。进程在审计写入前中断时，可以依据预写入清单发现未完成操作。磁盘变化与当前进程加载的代码是两回事：应用和回滚后都需重启 DSH，再结合磁盘规划和服务自检确认结果。

升级或卸载插件不会删除上述用户数据，也不会自动撤销宿主修改。需要恢复宿主时，应先显式回滚补丁并移除独立叠加的 overlay，再卸载。

## 测试能保证什么、不能保证什么

项目共有 **43 个套件**。`npm test` 跑常规测试，真实 DSH 和升级重启套件单独运行。

| 类别 | 套件 | 验证范围 |
|---|---|---|
| 纯逻辑 | `host_api` · `rows` · `guard` · `preset_model` · `presets` · `preset_adapter` · `preset_transfer` · `prompt_framing` · `section_slots` · `section_override` · `section_order` · `prompt_selection` · `prompt_library` · `prompt_store` · `library_migration` · `heartbeat` | 数据模型、校验、迁移及错误边界 |
| 宿主集成 | `capabilities` · `capability_lifecycle` · `host_patch` · `host_recovery` · `preset_import` · `session_injection` · `host_integration` · `capability_management` · `editor_revision` · `persistence` · `review` · `preset_controls` | 路由、文件事务、版本冲突拒绝、明确会话实际装配、开关、生命周期及恢复；使用临时文件和服务替身 |
| 界面与请求 | `client_render` · `preset_transfer_ui` · `editor_usability` · `editor_actions` · `editor_drafts` · `prompt_framing_ui` · `capability_management_ui` · `page_ui` · `host_dom` · `controls_ui` | 组件衔接、未保存草稿及离开主面板后的恢复、独立页面编辑与应用分离、旧响应覆盖保护、导入重复提交、新旧 React 挂载、错误区域和卸载保护 |
| 扫描覆盖 | `syntax_scan` | 新增入口、嵌套目录及 JS/MJS/CJS 文件发现 |
| 验证与状态 | `verification_status` | 按依赖跳过、真实失败保留，以及配置、加载、冲突与待重启的区分 |
| 真实宿主 | `dsh_runtime` | 按宿主代际选择独立运行脚本；新版验证增量提示词、撤回与入口管理；旧版还验证沙箱源码在新进程应用和恢复 |
| 升级与重启 | `upgrade_restart` | 使用解压后的两个发行包及官方宿主，在五个独立进程间核对数据、预设应用和实际装配；运行方法见 [安装文档](install.md) |
| 文档 | `docs` | 版本、声明、路由、包白名单及文档链接一致性 |

### ⚠️ 它们不保证这些

- 常规界面测试使用 React 替身，不证明实际浏览器的布局和样式正确。
- 真实宿主测试使用固定模型响应和不执行命令的 shell 接口，不评价真实模型的输出质量。原生插件管理验证使用真实 Profile 写入与 Loader 重载，仅将 HMR 串行队列替换为直接执行接口，不覆盖真实文件监听器行为。
- 两个 Agent 的独立计数和新进程补丁行为有测试；多个 DSH 进程共享状态文件时，没有跨进程写入锁。
- 两个提示词包的哈希一致，不等于全部宿主服务或社区插件都兼容。旧版完整增强流程的既有实测环境为 Windows x64、Node 22.23.2、DSH 0.2.0-rc.2；本次用 Node 24.24.0 重新验证旧版，并独立验证 DSH 0.3.0-rc.2。新版不延用旧版源码补丁验收结论。

### 运行验证

```powershell
npm test
npm run harness:check
npm run test:dsh -- "D:\Node\node_global\node_modules\@deepseek-ai\dsh"
npm run test:dsh:clean -- "D:\Node\node_global\node_modules\@deepseek-ai\dsh"
```

将安装目录换成实际路径。`test:dsh` 检查验证所用宿主包的 `[dsh-purge]`、`[dsh-em]` 标记，仅跳过依赖被修改文件的验证项；不可读依赖和断言失败仍报失败。结果分别统计通过、跳过、失败，并列出完成的断言数；跳过不计通过，也不能当完整验收。

`test:dsh:clean` 从官方 registry 安装精确 DSH 版本及其全部依赖，不再借用本机依赖；使用临时目录，验证后清理。可直接传版本（如 `npm run test:dsh:clean -- 0.3.0-rc.2`），也可传安装目录及可选的精确版本。它要求零跳过、零失败。测试不修改真实安装目录或用户配置。

`npm run release:check` 固定以 DSH **0.2.0-rc.2、0.3.0-rc.2** 为发行验收基准，先跑常规检查，再构建并安装 tgz，对发行包每个文件核对内容，并强制运行 `test:dsh:clean` 验证该安装包。不依赖本机 DSH 安装，本机版本不会改变基准。运行完整发行检查需使用满足新版 DSH 要求的 Node（当前为 `^24.22.3 || >=26.13.1`）；CI 在 Node 24 执行发行检查，Node 22 保留常规回归。核心版本、包路径、零跳过、零失败或完整执行任一条件不满足，都拒绝通过发行检查。

# v0.5.1 真实模型对话验收

日期：2026-12-25（Asia/Shanghai）。结论：**请求链路 PASS，模型行为验收 BLOCK**。

## 环境与方法

- Windows x64、Node.js 24.24.0、官方 DSH 0.3.0-rc.2 完整依赖。
- 插件来自官方 CLI 安装的最终 v0.5.1 tgz；附件 SHA256 为 `efa240344e0634ac28dc2416546b02c5f00e58f18e626ffa9f7f7c102a880d57`。
- 复用已有连接 `rtoc / gpt-5.6-sol`，协议为 `openai-responses`，输出上限 1024。模型名是连接所声明的标识，不构成对服务商底层模型身份的认证。
- 两个真实 AgentLoop 会话 A、B，共 14 次成功模型调用，每次只有一个模型请求和一个 HTTP 200。全部插件状态和会话数据位于独立临时目录。
- 对比调用前的实际装配结果、`llm/stream` 请求、真正发出的 HTTP JSON 正文和可见回复。配置与凭据文件前后哈希一致；未修改日常 Profile、会话或运行实例。
- A 预设包括个人提示词、头部、尾部和人设前缀改写；B 使用另一套个人提示词和头尾，不勾选改写；另存一条始终不选用的提示词。

此前尝试 `rtoc / gpt-5.5`，首次请求返回 404 后停止；该连接的 `/models` 列表未列出它。以下统计只包含改用已配置且列出的 `gpt-5.6-sol` 后的 14 次调用，不把失败尝试计为成功。

## 结果

期望和实际格式为 `base / personal / head / tail`。请求列同时要求当前有效段落一致、替换或撤回通知存在、通知及正文按原顺序到达服务商；允许旧段落保留为历史。

| 次序 | 操作 | 请求 | 期望回复 | 实际回复 |
|---|---|---|---|---|
| 1 | A 已保存但不应用 | PASS | NATIVE / NONE / NONE / NONE | 一致 |
| 2 | A 首轮之后应用 A 预设 | PASS | REWRITE / A / A / A | NATIVE / NONE / NONE / NONE |
| 3 | B 首次请求前应用 B 预设 | PASS | NATIVE / B / B / B | 一致 |
| 4 | A 下一轮不改设置 | PASS | REWRITE / A / A / A | NATIVE / NONE / NONE / NONE |
| 5 | A 切到 B 预设 | PASS | NATIVE / B / B / B | NATIVE / NONE / NONE / NONE |
| 6 | 检查 B 不受 A 切换影响 | PASS | NATIVE / B / B / B | 一致 |
| 7 | A 明确选择原生 | PASS | NATIVE / NONE / NONE / NONE | 一致 |
| 8 | 再检查 B | PASS | NATIVE / B / B / B | 一致 |
| 9 | 开全局 A，A 跟随全局 | PASS | REWRITE / A / A / A | NATIVE / NONE / NONE / NONE |
| 10 | 关闭全局 | PASS | NATIVE / NONE / NONE / NONE | 一致 |
| 11 | B 的明确分配保留 | PASS | NATIVE / B / B / B | 一致 |
| 12 | 重新打开全局 | PASS | REWRITE / A / A / A | NATIVE / NONE / NONE / NONE |
| 13 | 删除改写，保留 A 预设其他提示词 | PASS | NATIVE / A / A / A | NATIVE / NONE / NONE / NONE |
| 14 | 删除改写后再检查 B | PASS | NATIVE / B / B / B | 一致 |

请求链路 14/14，通过实际消息来源标记核对状态和通知；跨会话没有 A 标记进入 B，未应用提示词没有进入有效装配。可见回复匹配 8/14；6 次不匹配均发生于 A，其首轮后更新未得到预期执行。第 7、10 次虽然回复匹配，但 A 此前也未按新增提示词回复，不能据此单独证明模型成功执行了关闭动作。

## 已定位的边界

DSH 0.3.0-rc.2 的 `dsh-system-prompt` 在正常多轮中追加增量系统消息，包括 `The following replaces...` 和 `The earlier instructions...no longer apply.`。这条连接没有声明 `systemPromptUpdate: in-history`；官方 `dsh-llm-pi-ai` 保留开头的系统提示词，把后续系统更新转为带 `<system-reminder>` 的用户消息。请求抓取证实了这一转换。

因此，“头尾在当前装配中位于最前和最后”不等于“每轮都物理移动到整个线上请求的最前和最后”；“改写正文已更新”也不等于“已把历史系统消息原地替换”。本轮模型在 A 中始终回复最初的原生配置，与更新被转为提醒的现象一致；单个模型和单轮样例不足以把全部原因归给适配器或模型。

插件现在把这条边界作为诊断信息展示：装配更新、请求传递和模型执行是三个不同状态。`in-history` 表示宿主保留中途 system 消息；没有该能力时，后续更新会变成 `<system-reminder>` 用户消息。页面在未拿到具体 provider/model 能力声明时显示“模型能力未知”，不会把请求送达误报成模型已经执行。

最初的验收脚本误把缺少 `in-history` 元数据解释为每轮重建前缀，错误要求历史标记消失。已修正为按宿主来源元数据还原当前有效段落，验证每次替换、撤回及实际传输顺序。旧结果保留；通过 `--verify-evidence` 离线复核原有 14 次线上证据，没有为修正判断再请求模型。离线复核保留 6 次模型行为失败，整体命令仍退出 1。

## 可复现方式

默认 `npm test` 和 `release:check` 不调用付费模型。真实模型脚本当前限定已有 `openai-responses` 连接，凭据以现有引用读取，只在内存交给宿主适配器。

```powershell
node scripts/live_dialogue_evidence_test.mjs
node scripts/live_dialogue_test.mjs --allow-model-requests <官方DSH目录> <已安装插件目录> <Profile补丁文件> <凭据文件> <连接ID> <模型ID>
node scripts/live_dialogue_test.mjs --verify-evidence <本次临时证据目录>
```

每次实跑生成 `report.json`、`model-requests.json`、`provider-payloads.json`；离线复核另写 `delivery-review.json`。新记录只保留可见文本、系统来源及白名单传输字段，排除请求头、密钥、推理正文和不透明回放内容。原始运行报告不会被复核覆盖。

本次不是浏览器点击验收、完整用户 Profile 验收或多模型效果基准；没有测试可选增强能力、工具调用或新版宿主源码补丁。没有修改插件运行时代码，也没有重打 v0.5.1 标签或替换附件。

后续优先验证宿主针对不同协议的系统更新契约，并在页面区别“当前装配已更新”和“线上以提醒送达”；在契约和可见结果都验证前，不应承诺已有会话切换后模型必然执行新提示词。

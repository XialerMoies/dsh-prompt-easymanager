# EM 对比后的改进与验收 · 2026-12-28

范围：0.5.3 工作区改进，同步用户现有 3080 实例。不创建新宿主、不发版、不提交推送，不启用行为增强、strong 或应用补丁。

## PASS：实现与离线验证

1. 段落来源：按命名空间区分 purge、EM、已知 DSH 段名及未知来源；已知段名不证明正文为未修改的官方原文。当前注册表和本次装配分开读取，缺席只描述当前会话，不推断宿主删除或改名。缺席改写仍可查看、编辑、删除，不因空原文显示为 0 字。核心见 `scripts/lib/section-provenance.mjs`、`scripts/lib/routes/sections.mjs` 与 `client.editor.sections.js`。
2. 日常界面：去掉提示词位置后缀重复，内部 ID 移入展开内容；列表选择明确为“已选择”，不冒充应用。增强入口关闭时显示真实保存值，参数可先编辑保存；未运行状态集中显示，正常关闭不逐行制造告警。内容查看使用中文状态，注明来源来自当前会话，可能含其他插件。
3. 会话更新：应用弹窗按明确选择的会话只读查询能力，区分 in-history、提醒降级、未声明和未知；取消或切换目标会使旧响应失效。旧历史保留，模型遵循独立核对。不新增用户此前不需要的“应用并新建会话”流程。
4. 单项能力：分别记录接口支持、运行状态、已验证范围、冲突、限制与测试路径。已验证版本关闭入口不再误报接口未知。新版工具描述调整仍不支持，不用同名工具遮蔽破坏继承的允许/拒绝限制。
5. 文档：同步当前三个页签、编辑弹窗、保存和应用差别、配置查看与实际调用证据、现代审批上下文及真实模型验收边界。增加 `docs/session-workbench.md`，测试套件总数与文件名单同步。

验证记录：

- `npm test`：通过；包括来源、评分器、路由、客户端与文档回归。客户端 611、页面 123、宿主替身集成 422、文档 190 条断言通过。
- `npm run harness:check`：188 个文件语法扫描和 21 个客户端文件 props 检查通过。
- `npm run test:dsh`：复用本机官方 DSH 0.4.0-rc.1 完整依赖，13 项、202 条断言，零跳过、零失败。
- `npm run test:dsh:projection`：提醒降级和 in-history 的官方适配器 HTTP 投影；14 次固定生命周期回复，零外网。
- `node scripts/session-workbench.mjs --offline <installed-host>`：同一真实 AgentLoop 会话五轮，18 次脚本响应、0 次网络调用，配置、CSV 和报告文件检查通过；遵循评分始终 `unverified`。
- `npm pack --ignore-scripts --dry-run --json`：110 个文件，包含来源模块及新增说明，不包含多轮验收脚本和评分器。未改发行版本。

五轮产物记录保留于临时目录 `em-session-workbench-SLbQ8P/report.json`。本轮只用已安装宿主服务，没有启动另一套 Web 实例。

## 真实页面

现有 3080 同步前留存原文件和 SHA-256 收据于临时目录 `em-sync-3080-20261228-xiias6z2`。重启的是同一个已安装 DSH 的 web Profile。

已实际点击预设编辑/取消、查看内容、指定会话应用/取消、个人提示词展开、系统改写、运行参数草稿/取消及能力清单。当前用户数据的真实页面可见 purge 来源、已注册但本次未装配的段落，以及 in-history 应用提示。515px 窄屏和 1822px 桌面宽屏完成走查，宽屏无页面或运行区横向溢出，浏览器控制台无 error。未实际应用预设、发送模型消息或启用可选能力。

最终同步后追加复核：缺席改写实际显示保存的 24 字及只读正文、编辑和删除入口；查看内容显示中文来源及状态。重启期间旧页面曾记录两条旧 revision 的 chunk 加载错误，完整刷新后不再新增；不把历史错误清空当作修复证据。最终进程 PID 25416，加载心跳为 ready，运行指纹与安装目录磁盘指纹一致。最终浏览器验收前后，EM 状态、提示词 catalog 与 web Profile patch 的 SHA-256 一致。窗口尺寸覆盖已恢复为默认值。

关键实现定位：`scripts/lib/section-provenance.mjs:7` 来源判定；`scripts/lib/routes/sections.mjs:117` 缺席正文契约（POST 同样修正）；`client.editor.sections.js:230` 缺席正文展示和编辑；`client.editor.capabilities.js:171` 保存值状态；`client.page.js:543` 内容状态翻译；`scripts/lib/capabilities/inventory.mjs:32` 单项测试范围；`scripts/session-workbench.mjs:16` 真实调用显式开关与预算；`scripts/lib/session-workbench.mjs:69` 传输、产物和模型评分分离。

## BLOCK：真实模型的多供应商结论

当前没有新的费用额度，未执行新的付费请求。历史额度已消费，不能复用。离线、官方投影及浏览器通过不代表 EM 比原生或 purge 有稳定效果优势。

可执行下一步：按 `docs/session-workbench.md` 先固定供应商、模型、in-history/提醒两条连接、重复次数及总额度，再以 `--allow-model-requests` 执行。每次只运行一个连接，原配置只读，工具只允许临时目录固定文件；报告分别保存真实 HTTP 投影、实际工具轨迹、产物、检查器结果及遵循评分。单个样本的 `passed-sample` 不能外推成稳定遵循率。实现入口 `scripts/session-workbench.mjs`，预算和评分契约 `scripts/lib/session-workbench.mjs`。

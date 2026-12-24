# v0.5.2 RC 兼容验证

日期：2026-12-25。目标为 DSH 0.2.0 至 0.3.0 之间已发布的所有 RC，共 17 个；不包括 alpha、未发布 RC 或未来版本。

## 更新原因与目标

原有发行运行基准只有 0.2.0-rc.2、0.3.0-rc.2；0.2.1 和 0.2.2 的接口变化不能由端点版本代表。0.5.2 将目标清单、允许安装范围、证据等级和发行测试分开管理。

- 核心：个人提示词、预设、独立系统改写、头尾、会话分配、撤回、Markdown 导入导出。
- 页面：原生组件、独立导航、三处预设选择器与能力状态。
- 增强：逐项保留接口检测和失败原因，不把核心兼容外推到工具描述、审批 context 或宿主补丁。
- 模型行为：沿用既有真实模型失败记录；固定响应运行测试不代表真实模型遵循率。

## 官方源码核对

来源为 npm 官方 registry 的精确版本。命令：

```powershell
npm run test:compat:source -- docs/reviews/dsh-rc-source-audit.json
```

只在内存读取 7 个服务包（system-prompt、agent、agent-loop、persona、llm、plugin-manager、agent-preset-registry）的入口及类型声明，校验 registry SHA-512 并记录文件 SHA-256。不安装依赖、不执行包、不启动端口、不读取用户 Profile。

17 个 RC 的受检符号均存在。结果见 [机器记录](dsh-rc-source-audit.json)。这不是完整依赖或函数行为验收，也不覆盖所有客户端包。

system-prompt 入口分为 5 组不同内容：0.2.0 两版、0.2.1 五版、0.2.2-rc.1、0.2.2-rc.2～rc.5、0.3.0 五版。0.2.1 已有 refreshContext，不能把上下文接口变化简单按 0.3 划线。部分中间版本只有 refreshContext、没有 systemUpdates，两者也不能当作相同的增量消息契约。

## 运行与发行检查

`scripts/dsh-rc-versions.json` 为唯一 RC 清单。`release:check` 默认逐版下载官方完整依赖、构建并安装当前 tgz，要求该版本零失败、零跳过。CI 使用 `DSH_RELEASE_VERSION` 对同一清单分片，输出明确标为单版本验收；未知版本会拒绝运行。

本机遵守不再安装额外 DSH 的要求，不执行会下载宿主的完整发行检查。逐版 CI 完成前，新增版本的商城兼容状态为 unknown，已有实测证据保留，不用源码符号核对覆盖实际失败。

当前状态：源码核对通过；完整逐版运行和浏览器验收尚未完成。未发布 tag 或 GitHub Release。

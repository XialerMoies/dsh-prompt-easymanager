# 安装与更新

## 安装发布版本

0.5.2 当前待发行；固定 tag 安装在发布后可用。本地生成的 0.5.2 tgz 可按下一节安装，也可显式跟随开发分支。

```powershell
dsh plugin --profile web add github:XialerMoies/dsh-prompt-easymanager#v0.5.2
```

将 `web` 换成实际 Profile 名称。安装或更新后重启 DSH Web。可用版本见 [发行版列表](https://github.com/XialerMoies/dsh-prompt-easymanager/releases)。

## 使用 tgz

从对应发行版下载 `.tgz`，在该文件所在目录运行：

```powershell
dsh plugin --profile web add "file:./dsh-prompt-easymanager-0.5.2.tgz"
```

文件名应与实际下载的附件一致；也可以使用带引号的绝对 `file:` 路径。

## 更新

固定标签不会自动跳到新标签。升级发布版本时，把安装命令中 `#v0.5.2` 换成目标发行版标签，再执行 `add`。

如果希望跟随开发分支，可以显式安装 `#main`：

```powershell
dsh plugin --profile web add github:XialerMoies/dsh-prompt-easymanager#main
```

之后运行：

```powershell
dsh plugin --profile web update dsh-prompt-easymanager
```

GitHub 依赖会被锁定到精确提交；更新需要重新解析所选引用。`main` 可能包含未发行的改动，不等于一个固定发布版本。

## 本地修改与缓存

发行包在 `npm pack` 时刷新 `client.js` 的资源版本，使本地客户端分块使用新缓存地址。开发中只修改 `client.*.js` 分块时，运行 `npm run bump:rev`，同步改动后重启 DSH 并刷新页面。

## 升级与进程重启验收（开发者）

### 本地预览检查

先在目标 Profile 中通过 DSH 安装工作区的本地链接，再从源码目录执行：

```powershell
npm run dev:check -- --host "C:/test/host/node_modules/@deepseek-ai/dsh" --home "C:/test/dsh-home" --profile web --port 3094
npm run dev:preview -- --host "C:/test/host/node_modules/@deepseek-ai/dsh" --home "C:/test/dsh-home" --profile web --port 3094
npm run dev:check -- --host "C:/test/host/node_modules/@deepseek-ai/dsh" --home "C:/test/dsh-home" --profile web --running
```

`dev:check` 只读核对宿主包、Profile 插件链接、数据文件 JSON 和源码指纹；加 `--running` 后，还核对加载进程、实际源码目录和加载时指纹。同版本源码有改动也会提示重启。缺链接时先修复安装，脚本不会自动重装或重建用户数据。

`dev:preview` 先检查端口，再后台启动指定宿主，等本次进程写出 `ready` 加载记录后返回进程号和地址。端口被占用时拒绝启动，不停止已有进程。启动失败只停止本次创建的进程；日志保存在指定 home 的 `dev-preview.log`，可能含本地登录地址，请勿公开粘贴。加载成功仅确认插件就绪，页面仍需浏览器验收。

### 升级流程

在源码仓库中运行以下脚本，参数依次为旧、新发行包解压后的 `package` 目录，以及旧、新官方 DSH 的包目录（均含 `package.json`）：

```powershell
node scripts/upgrade_restart_test.mjs "C:/test/old/package" "C:/test/new/package" "C:/test/host-old/node_modules/@deepseek-ai/dsh" "C:/test/host-new/node_modules/@deepseek-ai/dsh"
```

脚本用独立临时数据目录，先由旧包创建提示词、改写和预设，再由新包读取、保存和重启；最后关闭应用并再次重启。每阶段都是新 Node 进程，核对正文哈希、预设引用、全局和会话分配，以及宿主实际装配结果。两个宿主参数可填同一路径，以单独验证插件升级。

该脚本不发送模型请求，不修改日常 Profile，也不启用能力或宿主补丁。完成后输出证据目录；这是核心服务的进程重启验收，不替代 Web 页面点击或可选能力的单独验收。需要准备官方宿主及其完整依赖，因此不加入默认 `npm test`。

## 卸载与数据

```powershell
dsh plugin --profile web remove dsh-prompt-easymanager
```

预设和提示词保存在 `$DSH_HOME` 下，不会随卸载删除：

- `dsh-prompt-easymanager-state.json`：预设、会话分配、共享改写与能力配置。
- `prompts/catalog.json` 和 `prompts/*.md`：个人提示词库。
- `dsh-prompt-easymanager/`：宿主补丁备份、操作记录，以及可能保留的导入恢复资料。

关闭或卸载强模式不会自动还原已经修改的宿主文件，也不会移除另行叠加的 overlay。需要还原时先完成回滚并重启；细节见 [权限与恢复说明](permissions.md)。

需要备份或迁移一套组合时，可使用 [预设 Markdown 导入导出](preset-transfer.md)；完整备份则保留上述数据目录。

## 依赖与版本

插件没有额外运行时依赖，界面组件由 DSH 提供。安装问题、兼容性和能力边界见 [权限说明](permissions.md)，改动记录见 [CHANGELOG](../CHANGELOG.md)。

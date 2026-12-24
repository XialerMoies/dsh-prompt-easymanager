# 安装与更新

## 安装发布版本

```powershell
dsh plugin --profile web add github:XialerMoies/dsh-prompt-easymanager#v0.4.0
```

将 `web` 换成实际 Profile 名称。安装或更新后重启 DSH Web。可用版本见 [发行版列表](https://github.com/XialerMoies/dsh-prompt-easymanager/releases)。

## 使用 tgz

从对应发行版下载 `.tgz`，在该文件所在目录运行：

```powershell
dsh plugin --profile web add "file:./dsh-prompt-easymanager-0.4.0.tgz"
```

文件名应与实际下载的附件一致；也可以使用带引号的绝对 `file:` 路径。

## 更新

固定标签不会自动跳到新标签。升级发布版本时，把安装命令中 `#v0.4.0` 换成目标发行版标签，再执行 `add`。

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

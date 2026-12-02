# 工具选择 更新日志

## 0.1.2（迁移至 monorepo，2026-12-02）
- 插件源码迁入 `dsh-mod-sel` monorepo（`packages/tool-picker`），纳入插件市场统一管理与索引发布。
- `package.json` 补齐 monorepo 发布约定：`engines.node`/`engines.dsh`、`files` 增列 `CHANGELOG.md`。
- 功能、版本号与源码内容保持不变（SHA256 与迁移前一致），仅调整发布元数据。

## 0.1.2（原始版本）
- 勾选对话可用的工具：未勾选工具的插件保持安装与配置，仅对模型隐藏。
- 设置保存后从所有会话的下一个步骤起即时生效。
- 限制：仅注册在单个 agent 上的工具（如部分 MCP 工具）无法隐藏。

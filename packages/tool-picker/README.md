# dsh-tool-picker

在设置中勾选对话可用的工具：**勾选**的工具保留在模型的工具目录中，**未勾选**
的工具不再提供给模型，但其插件保持安装与配置不变——卸载、重装、启用禁用都不
受影响，只有"模型能看到什么"变化。保存后从**所有会话的下一个步骤**起即时生效，
无需重启。

## 工作方式

- 设置页通过共享 `/api` 通道的精确路由（`POST /api/tool-picker-list`，
  与 `dsh-plugin-market` 同款模式）拉取当前所有可见工具清单（名称 + 简短说明）。
- 勾选状态存在本插件自己的 `hidden` 配置字段（cordis 补丁行
  `tool-picker`，见 `cordis.patch.yml`）——**不触碰 profile 中任何其它配置**。
- Host 侧通过 `ctx.tools.restrict({ deny: [...] })` 给每个 agent 的 scope 套
  工具掩码：被禁工具的插件仍挂载、仍配置，只是不出现在模型的工具目录里。

## 配置（cordis.patch.yml）

| 字段 | 默认值 | 说明 |
|---|---|---|
| `hidden` | `[]` | 模型不可见的工具名列表；volatile 配置，保存后即时生效 |

## 生效机制

- `agent/created`：新 agent 建立时立即套用当前掩码；
- `loader/volatile-update`：设置页保存 `hidden` 后，对所有存活 agent 重新套用；
- `agent/disposed` 与插件卸载：掩码随 agent 的 scope 自动销毁，不残留。

## 限制

- **仅注册在单个 agent 上的工具无法隐藏**（如部分 MCP 工具）：它们不经过
  全局 scope，`restrict` 找不到目标，保存时会在日志中告警并跳过这些名字。
- 掩码是"对模型隐藏"，不是卸载：被禁工具的插件依旧在运行。

## 设置入口

设置 → 插件 → **工具选择**（`dsh-tool-picker` 的设置卡片，命名空间
`dshToolPicker`）。

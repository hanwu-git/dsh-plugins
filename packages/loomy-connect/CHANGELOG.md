# Loomy 模型接入 更新日志

## 0.4.0 (2026-12-01)
- 新增凭据快照：把 Loomy 当前登录账号的 session 写入 DSH 凭据服务，key 形如 `loomy:account:<userId>`，按账号保存。
- 聊天请求改为「快照优先」：先取所选账号的快照，取不到再取最新快照，最后才回落到读取 Loomy 客户端缓存；旧配置行为不变。
- 设置卡片新增「拉取登录信息」按钮：POST 状态路由 `{action:"pull"}`，一次拉取 Loomy 缓存里的全部账号并逐条保存，提示「已从 Loomy 拉取 N 个账号」。
- 状态文档新增 `snapshots` 字段（userId、掩码手机号、保存时间），token 不下发到浏览器。
- 凭据服务不可用的 profile 仍可正常加载插件，退回旧的实时读取路径。
- 新增 `src/credentials.ts` 与设计文档 `docs/2026-12-01-loomy-connect-credential-snapshot-design.md`。

## 0.3.0 (2026-11-23)
- 支持在设置里选择聊天账号，请求走所选账号的会话；积分维持现状（读 Loomy 客户端当前显示值）。
- 增加左侧导航设置页（settings.section），布局与 WorkBuddy 一致。
- 移除 ui-primitives 依赖，改用本地控件，修复设置页空白。

## 0.2.0
- 输入框积分胶囊、倍率弹层；设置卡片积分面板（含合计）。

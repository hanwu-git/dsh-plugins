# 积分浮窗 更新日志 v0.2.1

> 本文件是 `CHANGELOG.md` 的新版本副本（0.2.0 → 0.2.1），原件保留不改。
> 日期：2026-12-03（北京时间 UTC+8）。

## 0.2.1 (2026-12-03)

### 新增：跟随模型中心的渠道开关

- 在「统一模型中心」里整条关闭某个渠道后，本浮窗对应行同步消失，两个界面口径一致。
- 开关值从 `localStorage` 的 `umc:disabled-providers:v1` 读取（统一模型中心写入），并监听 `umc:channels-changed` 事件即时刷新，不必等 60 秒轮询。
- 读取失败、键不存在或 `localStorage` 不可用时，回退为显示全部渠道——本插件不因另一个插件的数据问题而少显示内容。
- 各数据源新增 `channel` 字段，与统一模型中心的 provider id 一一对应（trae / workbuddy / qoder / qoderGlobal / loomy / tabbitCn / tabbitGlobal / doubao）。

## 0.2.0 (2026-12-03)

- 新增 Tabbit 国内版 / 国际版两行余额，读 `/plugins/dsh-connect-tabbit/usage` 的 `regions[].credits[]`。
- Tabbit 额度是订阅周期剩余百分比，按 `unit=percent` 原样展示。

## 0.1.0

- 初始版本：左下角「积分」入口，浮窗汇总各已接入平台当前积分余额。

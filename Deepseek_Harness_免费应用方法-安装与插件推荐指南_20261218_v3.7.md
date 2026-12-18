# DeepSeek Harness 免费应用方法-安装与插件推荐指南

| 项目 | 内容 |
|---|---|
| 最后更新 | 2026-12-18 |
| 版本基准 | DeepSeek Harness Desktop **0.3.0-rc.4**（老韩机 2026-12-18 实测；对话安装路径已在老韩机上完整验证） |
| 适用对象 | 首次接触 DSH 的普通同事（Windows） |
| 维护人 | 老韩 |
| 截图状态 | 正文截图已补齐（`image/` 目录，共 15 张） |

---

## 0. 整体思路（先看这一段）

整套配置分四步，全程约 30 分钟，**操作人只做三件事：装软件、登录、复制粘贴消息**：

1. **注册 DeepSeek 账号并安装 DSH 桌面版**——注册新账号有赠送额度（老韩 2026-12 实测注册送 6 元），足够完成本文全部操作；
2. **在 DSH 对话框里发一句话，让 DSH 自己装插件**——复制本文提供的安装消息粘贴到对话框，DSH 会自动完成安装并汇报结果，不用敲任何命令；
3. **装各平台桌面工具并登录一次**——这是「吃羊毛」的前提：各家连接插件读取的是你本机已登录的账号，登录一次之后插件直接复用，**不需要天天登录**；
4. **以后日常使用**——主要消耗各平台的免费积分/额度（羊毛），DeepSeek 账号的 6 元额度基本不会动；**各平台模型快慢差别明显，日常用哪个、怎么用，先看第 5 节**。

---

## 1. 第一步：注册账号并安装 DSH Desktop

### 1.1 注册 DeepSeek 账号

1. 打开 DSH 官网：<https://www.deepseek.com/harness/>；
2. 安装并首次启动 DSH 时，按提示注册/登录 DeepSeek 账号（与 chat.deepseek.com 同一账号）；
3. 新注册账号自带赠送额度——**老韩实测注册送 6 元**，完成本文全部操作绰绰有余（以官方页面实际显示为准）。

![官网下载页](image/img_20261206_183542.png)

### 1.2 下载安装 DSH Desktop（Windows）

三种入口任选其一：

| 入口 | 链接 |
|---|---|
| 官网产品页 | <https://www.deepseek.com/harness/> |
| 官网下载页 | <https://www.deepseek.com/download/> |
| Windows x64 直链 | <https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe> |
| 官方开源仓库 | <https://github.com/deepseek-ai/deepseek-harness> |

安装要点：

- 双击 exe，按普通 Windows 软件一路「下一步」；**桌面版自带运行环境，不需要装任何前置软件**；
- 装完启动，登录你的 DeepSeek 账号，随便发一条消息（如「你好」），有回复即安装成功。

![DSH 主界面 + 一次成功对话](image/img_20261206_183702.png)

---

## 2. 第二步：在对话框里让 DSH 自己装插件

**你不需要打开命令行。** DSH 本身就有「安装插件」的能力：你在对话框里说一声，它自己完成下载、安装、启用，并把结果汇报给你。

操作流程（就三步）：

1. 打开 DSH，新建一个会话；
2. 把本文第 3 节的**安装消息**复制粘贴到对话框发送（可以一条一条发，也可以发 3.0 节的「一键全装」消息）；
3. DSH 执行安装。**如果弹出一个「允许安装插件」的确认卡片，点「允许」即可**（一般每次会话问一次）；等 DSH 回报安装成功，再装下一个或进入下一步。

![对话框发送安装消息 / 确认卡片 / 安装成功回复](image/img_20261206_183852.png)

> 提示：以后**更新**插件、**卸载**插件也是一句话的事——「帮我更新 dsh-connect-trae 到最新版」「帮我卸载 dsh-timekeeper」。

---

## 3. 第三步：安装清单与安装消息

### 3.0 一键全装（推荐：一条消息装完 12 个）

把下面整段复制粘贴到 DSH 对话框发送，DSH 会逐个安装并汇报：

```
请依次帮我安装以下 12 个 DSH 插件，逐个安装并确认成功，最后汇总每个插件的安装结果。

A 组（官方插件）：
1. dsh-connect-trae
2. dsh-doubao-dock
3. dsh-connect-workbuddy
4. github:maoyaoweii/dsh-connect-tabbit
5. dsh-better-sidebar
6. dsh-context

B 组（老韩自研插件，GitHub 源）：
7. github:hanwu-git/dsh-plugins#path:packages/loomy-connect
8. github:hanwu-git/dsh-plugins#path:packages/unified-model-center
9. github:hanwu-git/dsh-plugins#path:packages/memory-nodes
10. github:hanwu-git/dsh-plugins#path:packages/composer-buttons
11. github:hanwu-git/dsh-plugins#path:packages/credit-hud
12. github:hanwu-git/dsh-plugins#path:packages/session-docs

安装过程中如需确认请直接执行；全部装完提醒我重启 DSH。
```

### 3.1 A 组插件逐个说明（官方插件，A4 为可选）

#### A1. dsh-connect-trae —— Trae 模型接入

把本机已登录的 **Trae**（国内版/国际版）模型接入 DSH：模型出现在 DSH 模型列表里，支持账号切换、用量/积分概览与每日签到领取。

**对话框发送**：`帮我安装 DSH 插件 dsh-connect-trae`

当前最新版（2026-12-04 实测）：4.19.6。

![dsh-connect-trae](image/img_20261206_184009.png)

#### A2. dsh-doubao-dock —— 豆包模型接入

把**豆包「工作」模型**带进 DSH：浏览器登录即可，**无需单独部署代理**；账号、模型与积分一处管理，支持流式回复、可见思考与工具调用。登录一次后模型直接出现在模型选择里。**当前版本（0.7.3）稳定性明显改善**：登录凭据绑定已修复（切换账号不再被误判暂停）、自动签到在慢网络下不再被中断、可正常识别豆包工作（DoubaoWork）客户端，日常使用更稳。

**对话框发送**：`帮我安装 DSH 插件 dsh-doubao-dock`

当前最新版（2026-12-10 实测）：**0.7.3**（老韩机已装并正常运行）。

> **使用注意**：用豆包插件时，**尽量不要两个任务同时跑**，否则两个任务可能互相干扰；如果确实有多个项目需要同时跑，**建议每个任务单独选择一个通道**（在模型选择里为该任务指定一个豆包模型通道），避免多个任务共用同一通道。另外豆包工作渠道**单次请求有 5 分钟超时限制**，复杂或长耗时任务建议拆成小步骤分批执行，避免整轮超时。

![dsh-doubao-dock](image/img_20261206_184058.png)

#### A3. dsh-connect-workbuddy —— WorkBuddy 模型接入

把本机已登录的 **WorkBuddy**（腾讯，国内/国际版）模型接入 DSH：每次刷新自动读取每个模型的积分倍率，支持逐模型图片输入开关、多账号切换，并提供每日签到与积分读数。

**对话框发送**：`帮我安装 DSH 插件 dsh-connect-workbuddy`

当前最新版（2026-12-04 实测）：5.36.1。

![dsh-connect-workbuddy](image/img_20261206_184143.png)

#### A4. dsh-connect-tabbit —— Tabbit 模型接入（GitHub 源，可选）

把**美团 AI 浏览器 Tabbit**（国内/国际两个渠道）的模型接入 DSH：支持本机浏览器登录态导入、签到、周期额度与模型倍率显示、工具调用透传。Tabbit 标准版永久免费，是目前最稳的「白嫖大模型」渠道之一。**注意其调用特性：接口常做到一半停止，使用时务必把任务拆小并及时监控，详见第 5 节**。

**对话框发送**：`帮我从 GitHub 安装 DSH 插件 github:maoyaoweii/dsh-connect-tabbit`

> ⚠️ 此插件 npm 上没有发布包，**只能走 GitHub 源**（上面消息里带 `github:` 前缀就是正确写法）。GitHub 直连偶尔超时，DSH 报错的话回复一句「重试」即可。当前版本（2026-12-04 实测）：0.4.11。**该平台目前额度较少、不作为主力推荐，按需安装**（羊毛对比见第 4 节）。

#### A5. dsh-better-sidebar —— 右侧栏工作台

把 DSH 右侧栏升级为完整工作台：文件树、文件查看与编辑、Git 变更、任务列表和侧边聊天，每个会话独立一列。日常让 AI 改文件时非常直观。

**对话框发送**：`帮我安装 DSH 插件 dsh-better-sidebar`

当前最新版（2026-12-04 实测）：0.33.0。

![dsh-better-sidebar 工作台](image/img_20261206_184227.png)

![dsh-better-sidebar 工作台](image/img_20261206_184307.png)

#### A6. dsh-context —— 上下文仪表盘

上下文洞察与管理：仪表盘 + `/context` 命令，随时看清当前会话的上下文由什么构成、占了多少、怎么演进，长会话不吃亏。

**对话框发送**：`帮我安装 DSH 插件 dsh-context`

当前最新版（2026-12-04 实测）：0.90.1。

![dsh-context](image/img_20261206_184342.png)

### 3.2 B 组：老韩自研插件逐个说明（GitHub 源）

> 全部走老韩公开仓库安装（语法已在老韩机实测验证）。装完同样重启 DSH 生效。

#### B1. dsh-loomy-connect —— Loomy 模型接入

把**讯飞 Loomy 桌面 App** 包含的模型直接接入 DSH，开箱即用：输入框显示 Loomy 积分胶囊与模型倍率弹层，设置卡片可查看积分与模型清单。**注意其调用特性：响应速度偏慢，适合不紧急的任务，详见第 5 节**。

**对话框发送**：`帮我从 GitHub 安装 DSH 插件 github:hanwu-git/dsh-plugins#path:packages/loomy-connect`

前置：先安装并登录 Loomy（地址见第 4 节）。

#### B2. @local/unified-model-center —— 统一模型中心

一个宽弹窗集中**所有已接入平台**的模型：横排标签切换渠道、按使用频率置顶常用、跨平台搜索、点击即切换会话模型。装完 A 组连接器后必装，切模型不再到处找。

**对话框发送**：`帮我从 GitHub 安装 DSH 插件 github:hanwu-git/dsh-plugins#path:packages/unified-model-center`

![统一模型中心](image/img_20261206_184426.png)

![统一模型中心](image/img_20261206_184446.png)

![](image/img_20261206_190542.png)

#### B3. dsh-memory-nodes —— 长期记忆

平台级 + 项目级两层长期记忆：向每个会话注入编译后的记忆节点，AI 会记住你的偏好与项目背景，跨会话不忘事；可在插件详情页一键把原始记录编译为结构化记忆。

**对话框发送**：`帮我从 GitHub 安装 DSH 插件 github:hanwu-git/dsh-plugins#path:packages/memory-nodes`

![dsh-memory-nodes](image/img_20261206_184537.png)

#### B4. @local/composer-buttons —— 输入框按钮组

输入框下方一排实用按钮：**润色提示词、刷新页面、重启应用**；插件设置里可逐个开关。给不熟悉托盘操作的同事，重启 DSH 就是点一下的事。

**对话框发送**：`帮我从 GitHub 安装 DSH 插件 github:hanwu-git/dsh-plugins#path:packages/composer-buttons`

![composer-buttons](image/img_20261206_184622.png)

![composer-buttons](image/img_20261206_184640.png)

#### B5. @local/credit-hud —— 积分浮窗

左下角一个「积分」入口，点开浮窗汇总各已接入平台的当前额度/积分余额：Trae、WorkBuddy、Loomy、Tabbit（国内/国际）、豆包。数据全部来自各连接插件的只读接口，不写任何配置。

**对话框发送**：`帮我从 GitHub 安装 DSH 插件 github:hanwu-git/dsh-plugins#path:packages/credit-hud`

![credit-hud 积分浮窗](image/img_20261206_184713.png)

#### B6. @local/session-docs —— 会话累计文档

在每轮回复末尾、官方交付卡片之外，新增一个「本次会话累计文档」清单：把本会话里 `present` 交付的文件和改动过的文件合并去重，按修改时间倒序，用文件卡片展示（图标、文件名、大小、修改时间），默认显示前 3 张，点「查看所有产物（N）」展开全部。交付文件主点击用系统默认应用打开，改动文件走右侧栏预览；卡片右键或点「⋯」可打开 DSH 共享文件菜单。官方每回合交付卡片完整保留。适合一轮对话交付/改动多个文件、回头找某个产物的场景。

**对话框发送**：`帮我从 GitHub 安装 DSH 插件 github:hanwu-git/dsh-plugins#path:packages/session-docs`

> 适配 DSH 0.3.0-rc.4+；老韩机 2026-12-18 实测正常。个别 Windows 机器 `.md` 没有默认应用，这类文件主点击会回退到侧栏预览，属正常现象。

### 3.3 以后怎么更新 / 卸载

都在对话框里一句话完成：

- 更新：`帮我更新 dsh-connect-trae 插件到最新版`
- 卸载：`帮我卸载 dsh-timekeeper 插件`

更新/卸载后重启 DSH 生效。

---

## 4. 第四步：吃羊毛——各平台工具安装与登录

> **核心逻辑**：连接插件读的是**本机已登录**的账号凭据。所以想吃哪个平台的羊毛，就先装哪个平台的桌面工具、登录一次；之后插件一直复用这份登录态，**不需要天天登录**（除非平台自身踢下线）。

| 平台 | 官网/下载地址 | 登录方式 | 羊毛内容 | 对应插件 |
|---|---|---|---|---|
| Trae | 国内 <https://www.trae.cn/>；国际 <https://www.trae.ai/> | 火山引擎/掘金账号 | 免费模型额度、每日签到、主力羊毛来源 | dsh-connect-trae |
| WorkBuddy | <https://workbuddy.tencent.com> | 微信扫码 | 免费积分、每日签到、主力羊毛来源 | dsh-connect-workbuddy |
| 豆包工作 | <https://www.doubao.com/download/desktop> | 手机号/扫码 | 会员模型额度、工作任务模型、最近有限流 | dsh-doubao-dock |
| Loomy | <https://loomy.xunfei.cn/> | 讯飞账号 | 新用户免费积分，每日签到送 5000 积分，最近有限流 | dsh-loomy-connect |
| Tabbit | <https://www.tabbit.com> | 浏览器内登录（或导入本机浏览器登录态） | 标准版永久免费，国内/国际两个渠道模型，额度较少，不推荐 | dsh-connect-tabbit |
| DeepSeek | <https://www.deepseek.com/harness/> | 注册即用 | 新号赠送额度（老韩实测 6 元） | 内置 |

操作要点：

1. **按需安装**：先只装你常用的平台（推荐起步组合：Trae + WorkBuddy），其余以后想吃再装；
2. **登录一次即可**：装完登录，凭据落在本机；重启 DSH 后插件自动读到；
3. **签到类羊毛**：Trae / WorkBuddy / 豆包工作的插件里带每日签到入口，顺手点一下额度更多。

---

## 5. 第五步：各平台模型调用特性与使用建议

> **老韩实测总结（2026-12-04）**：各平台模型接入后，**调用效率差别明显**。日常用哪个、怎么用，按下面的特性选，可以少踩很多坑。

| 平台 | 调用特性 | 使用建议 |
|---|---|---|
| **WorkBuddy** | **调用效率最高、响应最快** | 常规任务、长任务、批量处理的首选 |
| **Trae** | **调用效率最高、响应最快** | 同上，与 WorkBuddy、豆包并列为日常主力 |
| **豆包** | **调用效率最高、响应最快** | 同上，急事、批量任务优先用这三家的模型 |
| **Loomy** | **响应速度慢**，等待时间明显偏长 | 只用于不紧急、可以等的任务；赶时间时换上面三家 |
| **Tabbit（美团）** | **接口调用经常做到一半就停止**（中途中断） | **任务必须拆小**：一次只让 AI 做一件小步骤，做完确认结果再推进下一步；**执行时及时监控**，一旦中断立刻重试或换平台 |

使用要点：

1. **日常默认**：常规对话、写文档、改代码，优先选 **WorkBuddy / Trae / 豆包** 的模型，快且稳；
2. **Loomy 当备选**：响应慢，适合不赶时间的场景（如整理资料、慢慢打磨文案），赶时间时不要用，重要任务干脆换 WorkBuddy / Trae / 豆包，不要硬等；
3. **统一模型中心（B2）切模型很方便**：同一个会话里也能随时切平台，先快后慢、互不耽误。

---

## 6. 第六步：装完自检清单

重启 DSH 后逐条核对：

| # | 检查项 | 通过标准 |
|---|---|---|
| 1 | DSH 能正常对话 | 发消息有回复 |
| 2 | 插件已装 | 设置 → 插件里能看到 A 组 6 个 + B 组 6 个插件且均为启用状态 |
| 3 | 模型接入 | 打开模型选择器（或 B2 统一模型中心），能看到各平台模型分组 |
| 4 | 羊毛可用 | 对话里指定用某个平台模型（如 Trae 或 WorkBuddy 的某模型）能正常出答案 |
| 5 | 积分可见 | 左下角「积分」浮窗能显示各平台余额（B5） |
| 6 | 记忆生效 | 新会话问「你记得我的偏好吗」，AI 能引用记忆（B3 用一段时间后） |
| 7 | 累计文档清单 | 一轮对话交付/改动文件后，回合末尾出现「本次会话累计文档」卡片清单（B6） |

---

## 7. 常见问题（FAQ）

**Q1：DSH 回复说「没有安装插件的工具/权限」？**
个别会话模式没开放插件管理工具。两个办法：① 新开一个会话再试；② 用附录的命令行方式安装（备用方案，一样简单）。

**Q2：安装时弹出「允许」确认卡片，点了吗？**
点了「允许」DSH 才会执行安装，这是正常的安全确认，不是出错。装的插件以本文清单为准，清单外的安装请求一律拒绝。

**Q3：连接器装了，模型列表里没有对应平台？**
按顺序检查：① 对应平台桌面工具是否已安装并**登录**（见第 4 节）；② DSH 是否重启过；③ 安装了 Tabbit 的同事，检查插件配置页是否已登录/导入登录态。

**Q4：豆包插件不可用？**
`dsh-doubao-dock` 浏览器登录即可，无需单独部署代理；如登录或模型调用异常，先用 Trae / WorkBuddy。

**Q5：6 元额度怎么查看？会不会很快用完？**
DSH 设置 →「账号与余额」可看余额与用量。按本文配置后，日常对话走各平台羊毛额度，DeepSeek 余额只在平台都没额度时兜底，正常用不掉。

**Q6：插件会不会乱改我的文件？**
连接器类插件只读取本机已登录账号的凭据与额度信息，不做写操作；自研插件均为只读展示或记忆文件读写。

---

## 8. 附录：命令行备用方案（DSH 对话安装不可用时用）

正常情况用第 3 节的对话框消息即可。万一 DSH 会话提示没有插件管理工具（Q1），用下面的命令行方式，效果完全一样：

打开 PowerShell（开始菜单搜「PowerShell」），先定义变量：

```powershell
$dsh = "$env:ProgramFiles\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd"
# 装在别的目录请改成实际路径，例如：
# $dsh = "D:\Program Files\DHS\resources\runtime\cli\bin\dsh.cmd"
```

**A 组 6 条**：

```powershell
& $dsh plugin --profile desktop add dsh-connect-trae
& $dsh plugin --profile desktop add dsh-doubao-dock
& $dsh plugin --profile desktop add dsh-connect-workbuddy
& $dsh plugin --profile desktop add github:maoyaoweii/dsh-connect-tabbit
& $dsh plugin --profile desktop add dsh-better-sidebar
& $dsh plugin --profile desktop add dsh-context
```

**B 组 6 条**：

```powershell
& $dsh plugin --profile desktop add github:hanwu-git/dsh-plugins#path:packages/loomy-connect
& $dsh plugin --profile desktop add github:hanwu-git/dsh-plugins#path:packages/unified-model-center
& $dsh plugin --profile desktop add github:hanwu-git/dsh-plugins#path:packages/memory-nodes
& $dsh plugin --profile desktop add github:hanwu-git/dsh-plugins#path:packages/composer-buttons
& $dsh plugin --profile desktop add github:hanwu-git/dsh-plugins#path:packages/credit-hud
& $dsh plugin --profile desktop add github:hanwu-git/dsh-plugins#path:packages/session-docs
```

装完重启 DSH。

---

*本文档由老韩基于本机 DeepSeek Harness Desktop 0.3.0-rc.4 编写维护（最后更新：2026-12-18）。对话框安装路径已在老韩机完整实测：官方目录插件（dsh-timekeeper@0.3.0）实装即启用、装后已卸载还原；GitHub 源安装串（github:maoyaoweii/dsh-connect-tabbit）被安装器正确识别；各插件 npm 最新版本核对于 2026-12-10，B6 会话累计文档于 2026-12-18 在本机实测；各平台模型调用特性与羊毛现状为老韩实测结论。*

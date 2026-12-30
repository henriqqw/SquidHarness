---
description: "宿主出站控制：WARP 状态与注册修复、托管凭据引用、共享代理身份轮换，以及提供商限流失败后的自动重试；供用户与维护者阅读。"
kind: "package-reference"
---

# @squidharness/squid-egress-control

[English](README.md) | 中文

## 概述

`@squidharness/squid-egress-control` 拥有 OpenCode Free 路由的宿主端出站轮换。它通过 `warp-cli` 可执行文件报告并修复 Cloudflare WARP 注册、在不暴露值的前提下管理用户提供的凭据引用、轮换 `ah-llm-pi-ai` 路由使用的代理身份，并在限流响应轮换身份后重试一次。它的聊天栏界面是 `@squidharness/squid-client-ui-egress-bar`；LLM 路由在每次请求前读取它的 `EgressRotationControl` 接口。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在同时提供 `subprocess` 与 `credentials` 的 profile 中挂载本插件。base bundle 把它挂在 `llm-pi-ai` 旁边。它暴露 `ctx.egress` 以及聊天栏调用的生成式 `egress` Remote 命名空间。

### 何时选择它

当 profile 使用轮换出站路由并需要 WARP 状态、注册修复、本地状态清除、用户提供的密钥管理以及提供商限流失败后的自动重试时，选择本包。当只需要一个静态代理配置且不需要 UI 控件时，可直接使用 `ah-llm-pi-ai` 路由而不挂载本包。

### 配置

```yaml
- name: '@squidharness/squid-egress-control'
  config:
    warpBinary: warp-cli
    warpStatePaths: []
    licenseCredentialRef: WARP_LICENSE_KEY
    keyRefs: []
    commandTimeoutMs: 20000
    autoRetry: true
    maxAutoRetries: 3
    retryDelayMs: 1000
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `warpBinary` | 裸 `warp-cli` 加平台候选路径 | 显式 `warp-cli` 路径或命令，通过子进程接口解析；设置后不再尝试 PATH 和平台候选路径 |
| `warpStatePaths` | 平台本地状态路径 | `clearLocalState` 删除的目录；非空值替换平台默认 |
| `licenseCredentialRef` | `WARP_LICENSE_KEY` | 存放 WARP license key 的凭据引用 |
| `keyRefs` | `[]` | 密钥对话框额外列出并编辑的凭据引用 |
| `commandTimeoutMs` | `20000` | 单次 `warp-cli` 调用超时 |
| `autoRetry` | `true` | 限流失败时是否轮换身份并请求一次重试 |
| `maxAutoRetries` | `3` | 单个 Turn 步骤允许的自动重试次数 |
| `retryDelayMs` | `1000` | 自动重试前的延迟，给新注册留出稳定时间 |

生成的[配置目录](../../../docs/config-catalog.zh.md#squidharnesssquid-egress-control)列出每个字段及其源声明。

### Remote 方法

- `status()` 报告 WARP 守护进程状态、代理身份索引与轮换次数，以及自动重试计数。
- `rotate()` 推进代理身份，在可执行文件解析成功时重新注册 WARP，并返回最新状态。
- `repairWarp()` 断开连接、复用已有 WARP 注册或创建新注册、在凭据解析成功时应用 license key，然后连接守护进程。
- `clearLocalState()` 断开 WARP、删除其注册、移除配置的状态路径，并重置本地轮换与重试计数。
- `keys()` 只列出托管凭据引用的存在性、来源与可写性事实。
- `setKey(ref, value)` 为托管引用保存去掉首尾空白后的非空值。
- `unsetKey(ref)` 从可写凭据源移除托管引用。

每个操作返回带有稳定失败码（`no-identity`、`warp-unavailable`、`warp-failed`、`unknown-key`、`invalid-key`、`credentials-failed`、`state-clear-failed`）的结果以及最新状态。

### 自动重试

服务以 waterfall 监听者身份监听 `agent/request-error`。它先委托 `next()`，并原样保留下游决定。对于 `RATE_LIMIT` 或 `QUOTA` 失败，或 HTTP 402/403/429，且该步骤还有重试预算时，它轮换身份、等待 `retryDelayMs`，并返回 `{ kind: 'retry' }`。不可重试的失败、轮换失败、信号中止以及每步预算耗尽都返回空值，让普通失败路径继续。重试计数按 Session 与 Turn 步骤记录，并在 `clearLocalState` 时重置。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

服务在 `egress` 服务键下扩展 `TypertRemoteService`，因此其装饰方法构成生成的 Remote 命名空间。它解析一次可执行文件并缓存规范路径；每条命令都通过 `ctx.subprocess.spawn` 运行，收集输出上限为 64 KiB，并带有有界超时。

身份轮换是共享的：`currentProxy(proxies)` 返回下一次请求应使用的代理，`advance(proxies)` 递增共享索引与轮换计数。`ah-llm-pi-ai` 通过浏览器安全的 `EgressRotationControl` 接口在限流响应前后分别调用两者，因此聊天栏显示的索引与下一次尝试使用的代理一致。

WARP 状态路径通过 `src/platform.ts` 按平台取默认值；删除按路径逐项收集结果，单条失败不会中断其余项，操作会以 `state-clear-failed` 报告失败路径。凭据列表只读取 `credentials.describe`，绝不读取值；写入通过 `credentials.set` 与 `credentials.unset` 执行，由凭据接口强制执行来源规则。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [OpenCode Free 轮换出站规范](../../../specs/llm/0001-opencode-free-rotating-egress.md) —— 本服务支持的的路由、代理轮换与 WARP 行为。
- [llm-pi-ai](../../llm/llm-pi-ai/README.zh.md) —— 读取轮换接口并发送 OpenCode 线路身份的适配器。
- [base bundle](../../bundle/base/README.zh.md) —— 在 OpenCode Free 路由旁挂载本服务的位置。
- [egress bar](../../client/ui-egress-bar/README.zh.md) —— 调用这些 Remote 方法的聊天栏界面。

-----

<a id="model-experience"></a>
## 模型体验

本服务改变承载请求的网络身份，并可能在限流响应后重新执行同一个提供商尝试；它不添加、删除或改写模型可见消息。对话与工具调用仍是记录在 Session 日志中的内容。

#### KV Cache 影响

对模型可见内容没有影响。重试尝试发送同一组装请求，因此可复用前缀保持不变；只有网络身份不同。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


这些限制界定了出站控制止步之处。它们是当前包约束，不是任务积压。

- **WARP 管理仅支持 Windows、macOS 与 Linux 的 `warp-cli`** —— 服务解析并运行 Cloudflare 客户端；缺少可执行文件时报告 `unavailable`，不会安装它。
- **不管理 Tor** —— 使用 Tor 的部署改为在 `ah-llm-pi-ai` 中把 HTTP(S) 代理条目指向其本地代理。
- **自动重试按 Turn 步骤有界** —— `maxAutoRetries` 限制单个 `turn:step` 对的重试次数；新 Turn 会重置按会话的映射，`clearLocalState` 会显式重置。
- **license key 是可选的** —— 仅当凭据引用解析成功时，`repairWarp` 与轮换才应用 license；WARP 免费注册本身就控制地址。
- **本地状态清除按配置路径执行** —— 配置列表为空时退回平台目录；无法移除的路径会使操作失败，并在 `detail` 中列出失败路径。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>

---
description: "聊天输入栏的出站控制条：WARP 状态、代理身份指示、自动重试计数、身份轮换、修复 WARP、清除本地状态以及受管密钥；面向 Web GUI 用户与维护者。"
kind: "package-reference"
---

# @squidharness/squid-client-ui-egress-bar

[English](README.md) | 中文

## 概述

Web GUI 出站控制条是会话输入栏停靠区中的紧凑胶囊条。它显示 WARP 连接状态、当前代理身份与轮换次数、自动重试计数，并提供刷新、密钥管理、身份轮换、修复 WARP 与清除本地状态。宿主行为位于 `@squidharness/squid-egress-control`；本包只拥有展示、注册者私有的状态源和类型化文案。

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

将本插件与 `ui-conversation`、`ah-api-remotes` 及宿主 `ah-egress-control` 服务一起挂载。控制条随后出现在每个会话的输入栏停靠区。状态标签依据宿主 Remote 更新，加载或变更进行中时图标操作会被禁用。

- **刷新**重新读取状态与受管凭据引用。
- **管理密钥**打开对话框，列出受管引用、保存去除首尾空格后的替换值或移除引用；变更进行中时操作保持禁用，保存失败时保留草稿。
- **轮换身份**推进代理索引并重新注册 WARP。
- **修复 WARP**复用或创建注册、应用已配置的许可证密钥并连接守护进程。
- **清除本地状态**断开 WARP、删除其注册与已配置的本地路径，并重置轮换计数。

每个操作都以 toast 报告结果，被拒绝的操作会把宿主错误码显示为本地化文案。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>Implementation internals — click to expand</summary>

插件通过 `ctx.slots.inject` 在 `conversation.composer.dock` 注册条目，因此会等待槽位声明并随插件 fiber 移除贡献。其词典也作为 effect 在 `egressBar` 命名空间下注册。

`createEgressSource` 拥有注册者私有的快照，并在框架首次订阅时并行读取 `status()` 与 `keys()`。新的重新加载开始后它会丢弃过期响应，分别发布成功的那一半，并在每次 Remote 变更前后跟踪正在执行的操作与最新状态。注入面通过 `hooks.egress` 分区暴露该状态源，并把 Remote 调用暴露为普通回调；组件通过 `useEgress` 读取快照，自身不含订阅代码。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [ah-egress-control](../../llm/egress-control/README.zh.md) — 本控制条调用的宿主服务、Remote 命名空间、WARP 命令和自动重试监听器。
- [ui-conversation](../ui-conversation/README.zh.md) — 声明输入栏停靠区并拥有周围的输入栏。
- [OpenCode Free 轮换出站规范](../../../specs/llm/0001-opencode-free-rotating-egress.md) — 本界面控制的出站轮换路线。

-----

<a id="model-experience"></a>
## 模型体验

间接通过控制条调用的宿主操作生效：身份轮换与自动重试可以改变承载模型提供方请求的网络身份，并重新执行受限的尝试。控制条本身不增加模型可见消息或工具。

#### KV Cache 影响

控制条本身无影响。宿主重试会重发相同的组装请求，因此可复用前缀保持不变。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


这些限制界定了当前控制条的适用范围。它们是当前的包约束，不是与宿主服务的对比或任务清单。

- **受管密钥是已配置的引用** — 对话框显示 `WARP_LICENSE_KEY` 与宿主服务配置的 `keyRefs`；它不新增任意凭据引用。
- **控制条不会打开设置面板** — 因为客户端没有以编程方式打开设置面板的 API，密钥管理在本包自己的对话框中进行。
- **WARP 命令需要宿主可执行文件** — 当 `warp-cli` 不可用时，控制条报告该状态，代理轮换仍是唯一可用的身份路径。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>

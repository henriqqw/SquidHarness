/** Locale bundles for the Squid Infinity Settings card. */

/** Locale keys the card renders. */
export type InfinitySettingsLocaleKey =
  | 'title' | 'summary' | 'description'
  | 'masterLabel' | 'masterHint'
  | 'routesTitle' | 'warpLabel' | 'warpHint' | 'protonLabel' | 'protonHint'
  | 'stateOff' | 'stateReady' | 'stateConnected' | 'stateUnavailable' | 'stateError' | 'notInstalled'
  | 'proxyPort'
  | 'statusPreparing' | 'statusReleasing' | 'statusRotating' | 'statusTesting' | 'statusIdle' | 'busy'
  | 'unavailableTitle' | 'unavailableBody' | 'loadError'
  | 'mullvadConnected' | 'mullvadDisconnected' | 'mullvadPaused'
  | 'mullvadWarpNotice' | 'mullvadProtonNotice'
  | 'degradedWarning'
  | 'quotaWait'
  | 'testButton' | 'rotateButton' | 'testing' | 'rotating' | 'saving'
  | 'testSuccess' | 'testSuccessNoIp' | 'testFailure' | 'rotateSuccess' | 'rotateFailure'
  | 'rotateConfirmTitle' | 'rotateConfirmBody' | 'protonConfirmTitle' | 'protonConfirmBody'
  | 'cancel' | 'close' | 'confirmRotate' | 'confirmProton'
  | 'lastRotation' | 'rotationQuota'
  | 'routeDisabledMaster' | 'routeUnavailable' | 'noActiveRoute' | 'actionBusy'
  | 'retry'

/** English copy. */
export const en: Record<InfinitySettingsLocaleKey, string> = {
  title: 'Squid Infinity',
  summary: 'A resilient OpenCode Free route with WARP or Proton egress rotation.',
  description: 'Keep OpenCode Free answering by switching egress identity when its quota runs out. Only one route is active at a time.',
  masterLabel: 'Squid Infinity',
  masterHint: 'Enables the route switches and automatic quota recovery for OpenCode Free.',
  routesTitle: 'Egress route',
  warpLabel: 'WARP',
  warpHint: 'Isolated proxy for OpenCode, probes, and egress checks. It does not change system routes or DNS.',
  protonLabel: 'Proton VPN',
  protonHint: 'Exclusive system tunnel. It pauses Mullvad while active and restores it when released.',
  stateOff: 'Off',
  stateReady: 'Ready',
  stateConnected: 'Connected',
  stateUnavailable: 'Unavailable',
  stateError: 'Error',
  notInstalled: 'Not installed',
  proxyPort: 'Proxy port {port}',
  statusPreparing: 'Preparing route…',
  statusReleasing: 'Releasing route…',
  statusRotating: 'Rotating egress identity…',
  statusTesting: 'Testing connection…',
  statusIdle: 'Idle',
  busy: 'Busy',
  unavailableTitle: 'Squid Infinity is not available',
  unavailableBody: 'The host plugin is not loaded in this deployment.',
  loadError: 'The Squid Infinity state could not be read.',
  mullvadConnected: 'Mullvad is connected.',
  mullvadDisconnected: 'Mullvad is not connected.',
  mullvadPaused: 'Mullvad was paused by Squid Infinity and will be restored when Proton is released.',
  mullvadWarpNotice: 'Mullvad compatibility: WARP uses an isolated proxy and leaves Mullvad unchanged.',
  mullvadProtonNotice: 'Mullvad compatibility: Proton pauses Mullvad while active and restores it afterwards.',
  degradedWarning: 'Squid Infinity is on without an active route. Quota refusals fail fast until a route is enabled.',
  quotaWait: 'OpenCode Free quota was refused; waiting for recovery until {time}.',
  testButton: 'Test connection',
  rotateButton: 'Rotate IP now',
  testing: 'Testing…',
  rotating: 'Rotating…',
  saving: 'Saving…',
  testSuccess: 'Connection is healthy. Egress IP: {ip}',
  testSuccessNoIp: 'Connection is healthy.',
  testFailure: 'Connection test failed.',
  rotateSuccess: 'Rotation finished. New egress IP: {ip}',
  rotateFailure: 'Rotation failed.',
  rotateConfirmTitle: 'Rotate egress identity?',
  rotateConfirmBody: 'Squid Infinity will disconnect the active route, clear the OpenCode session state, request a new identity, and reconnect. The current turn may fail if a prompt is in flight.',
  protonConfirmTitle: 'Pause Mullvad and enable Proton?',
  protonConfirmBody: 'Proton is an exclusive system tunnel. Squid Infinity will disconnect Mullvad now and reconnect it when Proton or Squid Infinity is turned off.',
  cancel: 'Cancel',
  close: 'Close',
  confirmRotate: 'Rotate IP',
  confirmProton: 'Enable Proton',
  lastRotation: 'Last rotation: {time}',
  rotationQuota: '{count} of {max} rotations used in the last hour',
  routeDisabledMaster: 'Turn on Squid Infinity before enabling a route.',
  routeUnavailable: 'This route is not available in this deployment.',
  noActiveRoute: 'Enable a route before using this action.',
  actionBusy: 'Wait for the current operation to finish.',
  retry: 'Try again',
}

/** Simplified Chinese copy. */
export const zh: Record<InfinitySettingsLocaleKey, string> = {
  title: 'Squid Infinity',
  summary: '为 OpenCode Free 提供 WARP 或 Proton 出口轮换的稳定线路。',
  description: '当 OpenCode Free 配额用尽时切换出口身份，让对话继续。同一时间只启用一条线路。',
  masterLabel: 'Squid Infinity',
  masterHint: '启用线路开关和 OpenCode Free 的自动配额恢复。',
  routesTitle: '出口线路',
  warpLabel: 'WARP',
  warpHint: '用于 OpenCode、探测和出口检查的隔离代理，不修改系统路由或 DNS。',
  protonLabel: 'Proton VPN',
  protonHint: '独占系统隧道。启用时暂停 Mullvad，释放后恢复。',
  stateOff: '关闭',
  stateReady: '就绪',
  stateConnected: '已连接',
  stateUnavailable: '不可用',
  stateError: '错误',
  notInstalled: '未安装',
  proxyPort: '代理端口 {port}',
  statusPreparing: '正在准备线路…',
  statusReleasing: '正在释放线路…',
  statusRotating: '正在轮换出口身份…',
  statusTesting: '正在测试连接…',
  statusIdle: '空闲',
  busy: '忙碌',
  unavailableTitle: 'Squid Infinity 不可用',
  unavailableBody: '此部署未加载主机插件。',
  loadError: '无法读取 Squid Infinity 状态。',
  mullvadConnected: 'Mullvad 已连接。',
  mullvadDisconnected: 'Mullvad 未连接。',
  mullvadPaused: 'Mullvad 已被 Squid Infinity 暂停，释放 Proton 时会恢复。',
  mullvadWarpNotice: 'Mullvad 兼容性：WARP 使用隔离代理，不改变 Mullvad。',
  mullvadProtonNotice: 'Mullvad 兼容性：Proton 启用时暂停 Mullvad，之后恢复。',
  degradedWarning: 'Squid Infinity 已开启但没有活动线路。启用线路前，配额拒绝会立即失败。',
  quotaWait: 'OpenCode Free 配额被拒绝；正在等待恢复到 {time}。',
  testButton: '测试连接',
  rotateButton: '立即更换 IP',
  testing: '测试中…',
  rotating: '轮换中…',
  saving: '保存中…',
  testSuccess: '连接正常。出口 IP：{ip}',
  testSuccessNoIp: '连接正常。',
  testFailure: '连接测试失败。',
  rotateSuccess: '轮换完成。新出口 IP：{ip}',
  rotateFailure: '轮换失败。',
  rotateConfirmTitle: '更换出口身份？',
  rotateConfirmBody: 'Squid Infinity 将断开当前线路、清除 OpenCode 会话状态、请求新身份并重新连接。正在进行的请求可能失败。',
  protonConfirmTitle: '暂停 Mullvad 并启用 Proton？',
  protonConfirmBody: 'Proton 是独占系统隧道。Squid Infinity 现在会断开 Mullvad，并在关闭 Proton 或 Squid Infinity 时重新连接。',
  cancel: '取消',
  close: '关闭',
  confirmRotate: '更换 IP',
  confirmProton: '启用 Proton',
  lastRotation: '上次轮换：{time}',
  rotationQuota: '过去一小时已使用 {count}/{max} 次轮换',
  routeDisabledMaster: '请先开启 Squid Infinity 再启用线路。',
  routeUnavailable: '此部署中该线路不可用。',
  noActiveRoute: '请先启用线路再使用此操作。',
  actionBusy: '请等待当前操作完成。',
  retry: '重试',
}

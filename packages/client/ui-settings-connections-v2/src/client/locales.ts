export type ConnectionsV2LocaleKey =
  | 'nav'
  | 'intro'
  | 'enginesTitle'
  | 'enginesIntro'
  | 'mcpTitle'
  | 'mcpIntro'
  | 'test'
  | 'ready'
  | 'notInstalled'
  | 'needsKey'
  | 'error'
  | 'version'
  | 'searchKeywords'

export const en: Record<ConnectionsV2LocaleKey, string> = {
  nav: 'Connections',
  intro: 'Agent programs, MCP servers and model providers.',
  enginesTitle: 'Agent Programs',
  enginesIntro: 'External agent programs registered as engines.',
  mcpTitle: 'MCP Servers',
  mcpIntro: 'Model Context Protocol servers providing tools to agents.',
  test: 'Test',
  ready: 'Ready',
  notInstalled: 'Not installed',
  needsKey: 'Needs key',
  error: 'Error',
  version: 'Version',
  searchKeywords: 'connections,engines,codex,claude,acp,mcp,servers,programs',
}

export const zh: Record<ConnectionsV2LocaleKey, string> = {
  nav: '连接',
  intro: '代理程序、MCP 服务器和模型提供商。',
  enginesTitle: '代理程序',
  enginesIntro: '已注册为引擎的外部代理程序。',
  mcpTitle: 'MCP 服务器',
  mcpIntro: '为代理提供工具的模型上下文协议服务器。',
  test: '测试',
  ready: '就绪',
  notInstalled: '未安装',
  needsKey: '需要密钥',
  error: '错误',
  version: '版本',
  searchKeywords: '连接,引擎,codex,claude,acp,mcp,服务器,程序',
}

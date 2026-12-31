/**
 * Squid Infinity host plugin: the opencode-chat ACP adapter, its controller,
 * and the authenticated Settings routes.
 * @module @squidharness/squid-experimental-infinity
 */

import type {} from '@squidharness/cordis-plugin-loader'
import type { Context } from '@squidharness/cordis'
import type {} from '@squidharness/squid-llm'
import type {} from '@squidharness/squid-host-webserver'
import { OpenCodeInfinityAdapter, PROVIDER_ROUTES } from './adapter.ts'
import type { Config } from './config.ts'
import { InfinityController } from './controller.ts'
import { registerInfinityRoutes } from './routes.ts'

export { Config } from './config.ts'
export type { Config as InfinityConfig } from './config.ts'
export { InfinityController } from './controller.ts'
export { OpenCodeInfinityAdapter, PROVIDER_ROUTES, DEFAULT_MODEL_ID } from './adapter.ts'
export { INFINITY_PATHS } from './routes.ts'
export type * from './types.ts'

/** Cordis function-plugin name. */
export const name = 'infinity'
/** The LLM seam, the route carrier, and the connection trust fence. */
export const inject = ['llm', 'webServer', 'connection']

/**
 * Apply the Squid Infinity host plugin.
 * @param ctx - plugin context.
 * @param config - validated plugin configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const controller = new InfinityController(config)
  const adapter = new OpenCodeInfinityAdapter(controller.config, controller)

  ctx.llm.registerConfigurableProviders([
    { provider: 'opencode-chat', displayName: 'Squid Infinity', settingsNs: ctx.fiber.entry?.options.id ?? name, settingsPath: [] },
  ])

  ctx.effect(() => {
    const release = ctx.llm.registerAdapter([...PROVIDER_ROUTES], adapter)
    return () => {
      release()
      adapter.dispose()
    }
  }, 'squid-infinity: adapter')

  registerInfinityRoutes(ctx, controller)

  ctx.effect(() => () => {
    void controller.dispose()
  }, 'squid-infinity: lifecycle')
}

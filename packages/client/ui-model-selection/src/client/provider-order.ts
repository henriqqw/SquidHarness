/** Shared provider display order and labels for the composer and command model pickers. */

import type { TranslateNS } from '@squidharness/squid-client-ui-slots'

/** Provider route under which llm-fallback lists the user's model combos. */
export const COMBO_PROVIDER = 'combo'

function rank(id: string): number {
  if (id === COMBO_PROVIDER) return 0
  if (id === 'opencode-chat' || id === 'opencode-free') return 1
  if (id === 'deepseek-account') return 2
  return id === 'deepseek-official' ? 3 : 4
}

/**
 * Put combos first, then the account and official providers, preserving every other relative order.
 * @param groups - Provider groups in catalog order.
 * @returns a sorted copy; model order within each group is unchanged.
 */
export function orderModelProviders<T extends { readonly id: string }>(groups: readonly T[]): T[] {
  return groups.toSorted((left, right) => rank(left.id) - rank(right.id))
}

/**
 * The localized name of a provider group; routes with locale-owned names are labeled by id.
 * @param provider - provider id and Host display name.
 * @param t - the `model` namespace translator.
 * @returns the label shown for the group.
 */
export function providerLabel(provider: { readonly id: string; readonly name: string }, t: TranslateNS<'model'>): string {
  if (provider.id === COMBO_PROVIDER) return t('provider.combo')
  return provider.id === 'deepseek-account' ? t('provider.account') : provider.name
}

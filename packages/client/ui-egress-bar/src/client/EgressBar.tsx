/**
 * EgressBar: compact composer-dock bar showing WARP, identity, and
 * automatic-retry status, with identity rotation, WARP repair, local-state
 * clear, and managed credential keys actions. Transient outcomes report
 * through the app Toast; the keys action opens the managed-reference dialog.
 */
import { useCallback, useRef, useState } from 'react'
import {
  Button, IconGlobeOutlineRegular, IconLinkOutlineRegular, IconRefreshOutlineRegular,
  IconShieldOutlineRegular, IconTrashOutlineRegular, IconWarningOutlineRegular, StateDot, Toast, Tooltip,
} from '@squidharness/squid-client-ui-primitives'
import type { StateDotState } from '@squidharness/squid-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, TranslateNS } from '@squidharness/squid-client-ui-slots'
import type { EgressErrorCode, WarpConnectionState } from '@squidharness/squid-egress-control/client'
import type { EgressActionOutcome, EgressBarInjected } from './slots.ts'
import { KeysDialog } from './KeysDialog.tsx'
import type { EgressBarKey } from './locales.ts'
import css from './EgressBar.module.css'

/** Full props of the composer-dock bar entry. */
export type EgressBarProps =
  PropsRuntime<'conversation.composer.dock'>
  & InjectFace<EgressBarInjected>
  & PropsLocale<'egressBar'>

interface ToastState {
  readonly id: number
  readonly text: string
  /** 'success' renders the check glyph; 'error' renders the warning glyph. */
  readonly tone: 'success' | 'error'
}

/** Strip label keys per WARP connection state. */
const WARP_LABELS = {
  connected: 'status.warp.connected',
  disconnected: 'status.warp.disconnected',
  unavailable: 'status.warp.unavailable',
  unknown: 'status.warp.unknown',
} as const satisfies Record<WarpConnectionState, EgressBarKey>

/** State-dot tones per WARP connection state. */
const WARP_DOTS = {
  connected: 'done',
  disconnected: 'warning',
  unavailable: 'idle',
  unknown: 'ongoing',
} as const satisfies Record<WarpConnectionState, StateDotState>

/** Copy keys for the stable failure codes an action result can carry. */
const ERROR_KEYS = {
  'no-identity': 'error.no-identity',
  'warp-unavailable': 'error.warp-unavailable',
  'warp-failed': 'error.warp-failed',
  'unknown-key': 'error.unknown-key',
  'invalid-key': 'error.invalid-key',
  'credentials-failed': 'error.credentials-failed',
  'state-clear-failed': 'error.state-clear-failed',
} as const satisfies Record<EgressErrorCode, EgressBarKey>

/** Localized failure text for a failed Remote action outcome. */
function failureText(result: EgressActionOutcome, t: TranslateNS<'egressBar'>): string {
  if (!result.ok) return t('error.transport')
  const code = result.value.error
  if (code === undefined) return t('error.generic')
  return t(ERROR_KEYS[code])
}

export function EgressBar({
  useEgress, onRefresh, onRotate, onRepairWarp, onClearLocalState, onSetKey, onUnsetKey, t,
}: EgressBarProps) {
  const snapshot = useEgress(value => value)
  const [keysOpen, setKeysOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [toast, setToast] = useState<ToastState | undefined>(undefined)
  const pendingRef = useRef(false)
  const toastSeq = useRef(0)

  const showToast = useCallback((text: string, tone: ToastState['tone']): void => {
    toastSeq.current += 1
    setToast({ id: toastSeq.current, text, tone })
  }, [])

  const runAction = useCallback(async (
    call: () => Promise<EgressActionOutcome>,
    okKey: EgressBarKey,
  ): Promise<boolean> => {
    if (pendingRef.current) return true
    pendingRef.current = true
    setPending(true)
    try {
      const result = await call()
      if (result.ok && result.value.ok) {
        showToast(t(okKey), 'success')
        return true
      }
      showToast(failureText(result, t), 'error')
      return false
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }, [showToast, t])

  const status = snapshot.status
  const warp = status?.warp
  const warpLabel = warp !== undefined
    ? t(WARP_LABELS[warp.state])
    : snapshot.loadFailed ? t('status.unavailable') : t('status.loading')
  const warpDot: StateDotState = warp !== undefined
    ? WARP_DOTS[warp.state]
    : snapshot.loadFailed ? 'error' : 'ongoing'
  const identityLabel = status === undefined
    ? undefined
    : status.identity.proxyCount > 0
      ? t('status.identity.proxy', {
        index: status.identity.proxyIndex % status.identity.proxyCount + 1,
        count: status.identity.proxyCount,
        rotations: status.identity.rotations,
      })
      : t('status.identity.direct', { rotations: status.identity.rotations })
  const autoLabel = status === undefined
    ? undefined
    : status.autoRetry.enabled
      ? t('status.auto', { retries: status.autoRetry.retries, max: status.autoRetry.maxPerStep })
      : t('status.auto.off')
  const controlsDisabled = pending || snapshot.busy !== undefined || snapshot.loading

  return (
    <>
      <div className={css.bar} data-egress-bar role="group" aria-label={t('bar.aria')}>
        <span className={css.statusGroup}>
          <span className={css.chip}>
            <StateDot state={warpDot} size={8} />
            <span className={css.chipText}>{warpLabel}</span>
          </span>
          {identityLabel !== undefined && (
            <span className={css.chip}>
              <span className={css.chipText}>{identityLabel}</span>
            </span>
          )}
          {autoLabel !== undefined && (
            <span className={css.chip}>
              <span className={css.chipText}>{autoLabel}</span>
            </span>
          )}
        </span>
        <span className={css.actions}>
          <Tooltip portal label={t('action.refresh')} side="top">
            <Button
              variant="toolbar"
              size="sm"
              className={css.iconButton}
              icon={<IconRefreshOutlineRegular />}
              aria-label={t('action.refresh')}
              disabled={controlsDisabled}
              onClick={onRefresh}
            />
          </Tooltip>
          <Button
            variant="toolbar"
            size="sm"
            className={css.keysButton}
            icon={<IconShieldOutlineRegular />}
            disabled={controlsDisabled}
            onClick={() => { setKeysOpen(true) }}
          >
            {t('action.keys')}
          </Button>
          <span className={css.divider} aria-hidden="true" />
          <Tooltip portal label={t('action.rotate')} side="top">
            <Button
              variant="toolbar"
              size="sm"
              className={css.iconButton}
              icon={<IconGlobeOutlineRegular />}
              aria-label={t('action.rotate')}
              disabled={controlsDisabled}
              onClick={() => { void runAction(onRotate, 'toast.rotate.ok') }}
            />
          </Tooltip>
          <Tooltip portal label={t('action.repair')} side="top">
            <Button
              variant="toolbar"
              size="sm"
              className={css.iconButton}
              icon={<IconLinkOutlineRegular />}
              aria-label={t('action.repair')}
              disabled={controlsDisabled}
              onClick={() => { void runAction(onRepairWarp, 'toast.repair.ok') }}
            />
          </Tooltip>
          <Tooltip portal label={t('action.clear')} side="top">
            <Button
              variant="toolbar"
              size="sm"
              className={css.iconButton}
              icon={<IconTrashOutlineRegular />}
              aria-label={t('action.clear')}
              disabled={controlsDisabled}
              onClick={() => { void runAction(onClearLocalState, 'toast.clear.ok') }}
            />
          </Tooltip>
        </span>
      </div>
      <KeysDialog
        open={keysOpen}
        keys={snapshot.keys}
        busy={pending || snapshot.busy !== undefined}
        onClose={() => { setKeysOpen(false) }}
        onSaveKey={(ref, value) => runAction(() => onSetKey(ref, value), 'toast.setKey.ok')}
        onRemoveKey={ref => runAction(() => onUnsetKey(ref), 'toast.unsetKey.ok')}
        t={t}
      />
      {toast !== undefined && (
        <Toast
          key={toast.id}
          text={toast.text}
          {...(toast.tone === 'success'
            ? { tone: 'success' as const }
            : { icon: <IconWarningOutlineRegular /> })}
          onDone={() => { setToast(undefined) }}
        />
      )}
    </>
  )
}

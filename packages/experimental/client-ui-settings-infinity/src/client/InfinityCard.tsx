/**
 * Settings card for Squid Infinity: master switch, mutually exclusive WARP and
 * Proton route switches, live status, Test connection, Rotate IP with
 * confirmation, and the Mullvad/Proton pause confirmation.
 * @module @squidharness/squid-experimental-client-ui-settings-infinity/card
 */

import { useEffect } from 'react'
import type {} from '@squidharness/squid-client-ui-plugin-manager/client'
import { Button, Modal, Switch } from '@squidharness/squid-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type { InfinityCardFace, InfinityOutcome, InfinityStateView, RouteView } from './infinity-card-controller.ts'
import css from './InfinityCard.module.css'

/** Props the renderer binds for the Squid Infinity Settings card. */
export type InfinityCardProps =
  PropsRuntime<'plugins.item'>
  & PropsLocale<'settings.infinity'>
  & InjectFace<InfinityCardFace>

function routeStateLabel(t: InfinityCardProps['t'], route: RouteView): string {
  if (!route.available && !route.installed) return t('notInstalled')
  switch (route.state) {
    case 'off':
      return t('stateOff')
    case 'ready':
      return t('stateReady')
    case 'connected':
      return t('stateConnected')
    case 'unavailable':
      return t('stateUnavailable')
    case 'error':
      return t('stateError')
    default:
      return t('stateOff')
  }
}

function operationLabel(t: InfinityCardProps['t'], state: InfinityStateView): string {
  switch (state.operation) {
    case 'preparing':
      return t('statusPreparing')
    case 'releasing':
      return t('statusReleasing')
    case 'rotating':
      return t('statusRotating')
    case 'testing':
      return t('statusTesting')
    default:
      return state.busy ? t('busy') : t('statusIdle')
  }
}

/**
 * Render the Squid Infinity Settings card.
 * @param props - runtime view, locale reader, snapshot, and card actions.
 * @returns the summary one-liner or the full card.
 */
export function InfinityCard(props: InfinityCardProps) {
  const { t } = props
  const state = props.useInfinityCard(snapshot => snapshot)
  const { view } = state

  useEffect(() => {
    props.refresh()
  }, [props.refresh])

  if (props.view === 'summary') return t('summary')

  const busy = state.pending !== 'none' || view?.busy === true
  const masterDisabled = state.pending !== 'none' || state.status === 'unavailable'
  const routeDisabledReason = !view?.enabled
    ? t('routeDisabledMaster')
    : busy
      ? t('actionBusy')
      : undefined
  const warpRoute = view?.routes.warp
  const protonRoute = view?.routes.proton
  const activeRoute = view?.lane === 'warp' ? warpRoute : view?.lane === 'proton' ? protonRoute : undefined
  const noRouteReason = view === null || !view.enabled || view.lane === 'none'
    ? t('noActiveRoute')
    : busy
      ? t('actionBusy')
      : undefined
  const actionDisabled = noRouteReason !== undefined
  const routeUnavailable = (route: RouteView | undefined): boolean => route === undefined || !route.available
  const warpDisabled = masterDisabled || routeDisabledReason !== undefined || routeUnavailable(warpRoute)
  const protonDisabled = masterDisabled || routeDisabledReason !== undefined || routeUnavailable(protonRoute)
  const warpDisabledTitle = routeDisabledReason ?? (routeUnavailable(warpRoute) ? t('routeUnavailable') : undefined)
  const protonDisabledTitle = routeDisabledReason ?? (routeUnavailable(protonRoute) ? t('routeUnavailable') : undefined)
  const mullvad = view?.mullvad
  const quotaActive = view !== null && view.quotaUntil !== null && view.quotaUntil > Date.now()
  const outcome = state.outcome

  return (
    <section className={css.card} aria-labelledby="squid-infinity-title">
      <header className={css.header}>
        <h3 id="squid-infinity-title" className={css.title}>{t('title')}</h3>
        <p className={css.description}>{t('description')}</p>
      </header>

      {state.status === 'unavailable' && (
        <div className={css.notice} role="alert">
          <strong>{t('unavailableTitle')}</strong>
          <span>{t('unavailableBody')}</span>
        </div>
      )}
      {state.status === 'loading' && view === null && (
        <p className={css.muted} role="status">{t('statusIdle')}</p>
      )}
      {state.status === 'error' && view === null && (
        <div className={css.error} role="alert">
          <span>{state.error ?? t('loadError')}</span>
          <Button variant="outline" size="sm" onClick={() => { props.refresh() }}>{t('retry')}</Button>
        </div>
      )}

      {view !== null && (
        <>
          <div className={css.masterRow}>
            <div className={css.rowText}>
              <span className={css.label}>{t('masterLabel')}</span>
              <span className={css.hint}>{t('masterHint')}</span>
            </div>
            <Switch
              checked={view.enabled}
              onChange={(next) => { props.toggleMaster(next) }}
              label={t('masterLabel')}
              disabled={masterDisabled}
            />
          </div>

          {view.enabled && view.lane === 'none' && (
            <p className={css.warning} role="status">{t('degradedWarning')}</p>
          )}

          {mullvad !== undefined && mullvad.installed && (
            <div className={css.notice}>
              <span>{mullvad.connected ? t('mullvadConnected') : t('mullvadDisconnected')}</span>
              {mullvad.pausedByInfinity && <span>{t('mullvadPaused')}</span>}
              <span>{t('mullvadWarpNotice')}</span>
              <span>{t('mullvadProtonNotice')}</span>
            </div>
          )}

          <fieldset className={css.routes}>
            <legend className={css.routesTitle}>{t('routesTitle')}</legend>
            <div className={css.routeRow}>
              <div className={css.rowText}>
                <span className={css.label}>{t('warpLabel')}</span>
                <span className={css.hint}>{t('warpHint')}</span>
                {warpRoute !== undefined && (
                  <span className={css.routeStatus}>
                    {routeStateLabel(t, warpRoute)}
                    {warpRoute.detail !== undefined && warpRoute.detail.length > 0 && <> — {warpRoute.detail}</>}
                  </span>
                )}
              </div>
              <Switch
                checked={view.enabled && view.lane === 'warp'}
                onChange={(next) => { props.toggleLane('warp', next) }}
                label={t('warpLabel')}
                disabled={warpDisabled}
                title={warpDisabled ? warpDisabledTitle : undefined}
              />
            </div>
            <div className={css.routeRow}>
              <div className={css.rowText}>
                <span className={css.label}>{t('protonLabel')}</span>
                <span className={css.hint}>{t('protonHint')}</span>
                {protonRoute !== undefined && (
                  <span className={css.routeStatus}>
                    {routeStateLabel(t, protonRoute)}
                    {protonRoute.detail !== undefined && protonRoute.detail.length > 0 && <> — {protonRoute.detail}</>}
                  </span>
                )}
              </div>
              <Switch
                checked={view.enabled && view.lane === 'proton'}
                onChange={(next) => { props.toggleLane('proton', next) }}
                label={t('protonLabel')}
                disabled={protonDisabled}
                title={protonDisabled ? protonDisabledTitle : undefined}
              />
            </div>
          </fieldset>

          <div className={css.status} role="status" aria-live="polite" aria-busy={busy}>
            <span>{operationLabel(t, view)}</span>
            {quotaActive && view.quotaUntil !== null && (
              <span>{t('quotaWait', { time: new Date(view.quotaUntil).toLocaleTimeString() })}</span>
            )}
            {view.lastRotation !== null && (
              <span>{t('lastRotation', { time: new Date(view.lastRotation.at).toLocaleTimeString() })}</span>
            )}
            <span>{t('rotationQuota', { count: view.rotationsLastHour, max: view.maxRotationsPerHour })}</span>
            {view.lastError !== null && (
              <span className={css.errorText}>{view.lastError.message}</span>
            )}
          </div>

          {state.error !== null && (
            <div className={css.error} role="alert">{state.error}</div>
          )}
          {outcome !== null && (
            outcome.ok
              ? <div className={css.success} role="status">{outcomeText(t, outcome)}</div>
              : (
                <div className={css.error} role="alert">
                  {outcomeText(t, outcome)}
                  {outcome.message !== undefined && outcome.message.length > 0 && <> {outcome.message}</>}
                </div>
              )
          )}

          <div className={css.actions}>
            <Button
              variant="outline"
              disabled={actionDisabled || state.pending === 'test'}
              title={actionDisabled ? noRouteReason : undefined}
              onClick={() => { props.testConnection() }}
            >
              {state.pending === 'test' ? t('testing') : t('testButton')}
            </Button>
            <Button
              variant="primary"
              disabled={actionDisabled || state.pending === 'rotate'}
              title={actionDisabled ? noRouteReason : undefined}
              onClick={() => { props.requestRotate() }}
            >
              {state.pending === 'rotate' ? t('rotating') : t('rotateButton')}
            </Button>
            {activeRoute === undefined && view.enabled && (
              <span className={css.muted}>{t('noActiveRoute')}</span>
            )}
          </div>
        </>
      )}

      <Modal
        open={state.dialog === 'proton'}
        onClose={() => { props.closeDialog() }}
        title={t('protonConfirmTitle')}
        closeLabel={t('close')}
        description={t('protonConfirmBody')}
        footer={(
          <>
            <Button variant="outline" onClick={() => { props.closeDialog() }}>{t('cancel')}</Button>
            <Button variant="primary" onClick={() => { props.confirmProton() }}>{t('confirmProton')}</Button>
          </>
        )}
      >
        <span />
      </Modal>
      <Modal
        open={state.dialog === 'rotate'}
        onClose={() => { props.closeDialog() }}
        title={t('rotateConfirmTitle')}
        closeLabel={t('close')}
        description={t('rotateConfirmBody')}
        footer={(
          <>
            <Button variant="outline" onClick={() => { props.closeDialog() }}>{t('cancel')}</Button>
            <Button variant="primary" onClick={() => { props.confirmRotate() }}>{t('confirmRotate')}</Button>
          </>
        )}
      >
        <span />
      </Modal>
    </section>
  )
}

function outcomeText(t: InfinityCardProps['t'], outcome: InfinityOutcome): string {
  if (outcome.kind === 'test') {
    if (!outcome.ok) return t('testFailure')
    return outcome.egressIp !== undefined
      ? t('testSuccess', { ip: outcome.egressIp })
      : t('testSuccessNoIp')
  }
  if (!outcome.ok) return t('rotateFailure')
  return outcome.egressIp !== undefined
    ? t('rotateSuccess', { ip: outcome.egressIp })
    : t('rotateSuccess', { ip: '—' })
}

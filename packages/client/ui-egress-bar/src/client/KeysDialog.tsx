/**
 * KeysDialog: managed credential references opened from the egress bar.
 * Each writable reference offers a replacement value and removal; the dialog
 * keeps entered values and open state until the Host accepts the change.
 */
import { useState } from 'react'
import { Button, Modal, StateDot } from '@squidharness/squid-client-ui-primitives'
import type { PropsLocale } from '@squidharness/squid-client-ui-slots'
import type { EgressKeyInfo } from '@squidharness/squid-egress-control/client'
import css from './KeysDialog.module.css'

/** Props of the managed credential keys dialog. */
export interface KeysDialogProps extends PropsLocale<'egressBar'> {
  /** Whether the dialog is open. */
  open: boolean
  /** Managed credential references with presence and writability facts. */
  keys: readonly EgressKeyInfo[]
  /** Whether an action is already running. */
  busy: boolean
  /** Close the dialog. */
  onClose: () => void
  /**
   * Store a replacement value for one managed reference.
   * @param ref - managed reference name.
   * @param value - replacement value.
   * @returns whether the Host accepted the value.
   */
  onSaveKey: (ref: string, value: string) => Promise<boolean>
  /**
   * Remove one managed reference.
   * @param ref - managed reference name.
   * @returns whether the Host removed the value.
   */
  onRemoveKey: (ref: string) => Promise<boolean>
}

export function KeysDialog({ open, keys, busy, onClose, onSaveKey, onRemoveKey, t }: KeysDialogProps) {
  const [drafts, setDrafts] = useState<Record<string, string>>({})

  const clearDraft = (ref: string): void => {
    setDrafts(current => ({ ...current, [ref]: '' }))
  }

  const draftOf = (ref: string): string => drafts[ref] ?? ''

  const save = async (key: EgressKeyInfo): Promise<void> => {
    const value = draftOf(key.ref).trim()
    if (await onSaveKey(key.ref, value)) clearDraft(key.ref)
  }

  const remove = async (key: EgressKeyInfo): Promise<void> => {
    if (await onRemoveKey(key.ref)) clearDraft(key.ref)
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('keys.title')}
      closeLabel={t('keys.close')}
      description={t('keys.description')}
      footer={<Button variant="outline" onClick={onClose}>{t('keys.close')}</Button>}
    >
      {keys.length === 0
        ? <p className={css.empty}>{t('keys.empty')}</p>
        : (
          <ul className={css.list}>
            {keys.map((key) => {
              const draft = draftOf(key.ref)
              const disabled = busy || !key.writable
              const presence = key.configured
                ? key.source === undefined
                  ? t('keys.configuredNoSource')
                  : t('keys.configured', { source: key.source })
                : t('keys.unconfigured')
              return (
                <li key={key.ref} className={css.row}>
                  <div className={css.meta}>
                    <code className={css.ref}>{key.ref}</code>
                    <span className={css.presence}>
                      <StateDot state={key.configured ? 'done' : 'idle'} size={8} />
                      <span>{presence}</span>
                    </span>
                  </div>
                  <div className={css.controls}>
                    <input
                      className={css.input}
                      type="password"
                      value={draft}
                      placeholder={t('keys.placeholder')}
                      aria-label={t('keys.inputAria', { ref: key.ref })}
                      autoComplete="off"
                      disabled={disabled}
                      onChange={(event) => {
                        const value = event.target.value
                        setDrafts(current => ({ ...current, [key.ref]: value }))
                      }}
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={disabled || draft.trim() === ''}
                      onClick={() => { void save(key) }}
                    >
                      {t('keys.save')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || !key.writable || !key.configured}
                      onClick={() => { void remove(key) }}
                    >
                      {t('keys.remove')}
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
    </Modal>
  )
}

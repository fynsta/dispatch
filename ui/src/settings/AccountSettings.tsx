import { Check, ChevronRight } from 'lucide-react'
import { useRef, useState, type CSSProperties } from 'react'
import { AllowAccess, Permissions } from './Access'
import { useSettingsUndo } from './undoing'
import { useSavedWhileTyping } from './useSavedWhileTyping'
import { CertificateSettings } from './Certificate'
import { PgpSettings } from './PgpKey'
import { accountColor, accountHue, COLORS, hexOfHue } from '../../../server/colors.ts'
import { accountPictogram, PICTOGRAMS, type PictogramId } from '../../../server/accounts/pictograms.ts'
import { call } from '../api'
import { ACCOUNT_KINDS, accountDetail, accountName, shortName } from '../../../server/accounts/names.ts'
import { Confirm } from '../components/Confirm'
import { Group, Hint, IconChoice } from '../components/Controls'
import { TextArea, TextBox } from '../components/TextBox'
import { t } from '../i18n'
import { AccountMark, Pictogram } from '../components/AccountMark'
import { StorageUsed } from '../components/StorageUsed'
import { useWork } from '../useWork'
import type { Account } from '../../../server/api/accounts.ts'

const ACCOUNT_FIELDS = ['label', 'name', 'color', 'pictogram'] as const
type Fields = { label: string; name: string; color: number; pictogram: PictogramId; signature: string }
export type AccountChanges = { account: Partial<Pick<Account, (typeof ACCOUNT_FIELDS)[number]>>; signature?: string }
export type SaveAccount = (changes: AccountChanges, was: AccountChanges, typedIn: Element | null) => void

const changesBetween = (one: Fields, other: Fields): AccountChanges => ({
  account: Object.fromEntries(ACCOUNT_FIELDS.filter((field) => other[field] !== one[field]).map((field) => [field, other[field]])),
  ...(other.signature !== one.signature && { signature: other.signature }),
})

function SharedMailboxes({ account, shared, onChanged, onOpen }: { account: Account; shared: Account[]; onChanged: () => void; onOpen?: (id: string) => void }) {
  const { cannotUndo } = useSettingsUndo()
  const [address, setAddress] = useState('')
  const { busy: adding, failure, setError, run } = useWork(onChanged)
  const needsAccess = Boolean(failure?.error.access)
  const error = needsAccess ? null : failure?.error.message

  function add() {
    if (!address.trim() || adding) return
    run(async () => {
      await cannotUndo(call('POST /api/accounts/:id/shared', { id: account.id }, { email: address.trim() }))
      setAddress('')
    })
  }

  return (
    <Group title={t('Shared mailboxes')} hint={t('A mailbox your team shares, such as info@, opened through this account. Its notifications start off.')}>
      {shared.length > 0 && (
        <ul className="shared-mailboxes">
          {shared.map((a) => (
            <li key={a.id}>
              <button type="button" className="shared-mailbox-row" disabled={!onOpen} onClick={() => onOpen?.(a.id)} aria-label={t('Settings for {name}', { name: accountName(a) })}>
                <AccountMark account={a} />
                <span className="shared-name">{accountName(a)}</span>
                {onOpen && <ChevronRight size={15} className="chevron" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="shared-add"
        noValidate
        aria-label={t('Add shared mailbox')}
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <TextBox
          type="email"
          value={address}
          onChange={(e) => (setAddress(e.target.value), setError(null))}
          placeholder={t('The shared mailbox’s address')}
          aria-label={t('The shared mailbox’s address')}
          spellCheck={false}
        />
        <button type="submit" className="ghost" disabled={!address.trim() || adding}>
          {adding ? t('Opening…') : t('Add')}
        </button>
      </form>
      {error && <p className="error small">{error}</p>}
      {needsAccess && <AllowAccess account={account} permission="shared" onAllowed={add} />}
    </Group>
  )
}

export function AccountSettings({
  account,
  accounts,
  signature,
  onSave,
  onMailbox,
  onRemove,
  onChanged,
  onOpen,
  onCertificate,
}: {
  account: Account
  accounts: Account[]
  signature: string
  onSave: SaveAccount
  onMailbox?: (sheet: 'autoreply' | 'filters') => void
  onRemove: () => void
  onChanged?: () => void
  onOpen?: (id: string) => void
  onCertificate?: () => void
}) {
  const through = account.via ? accounts.find((a) => a.id === account.via) : undefined
  const shared = accounts.filter((a) => a.via === account.id)
  const stored: Fields = { label: account.label ?? '', name: account.name, color: accountHue(account), pictogram: accountPictogram(account), signature }
  const [removing, setRemoving] = useState(false)
  const removed = useRef(false)
  const [fields, setFields] = useSavedWhileTyping(stored, (f) => ({ ...f, label: f.label.trim(), name: f.name.trim() }), (after, typedIn) => {
    if (!removed.current) onSave(changesBetween(stored, after), changesBetween(after, stored), typedIn)
  })

  const set = (change: Partial<Fields>) => setFields((f) => ({ ...f, ...change }))
  const shown = { ...account, label: fields.label.trim(), color: fields.color, pictogram: fields.pictogram }

  function remove() {
    removed.current = true
    onRemove()
  }

  return (
    <div className="account-settings">
      <div className="account-title">
        <AccountMark account={shown} large />
        <div>
          <h2>{accountName(shown)}</h2>
          <div className="muted small">{accountDetail(shown, account.via ? t('Shared mailbox, through {address}', { address: through?.email ?? '' }) : ACCOUNT_KINDS[account.kind])}</div>
          <StorageUsed account={account}>{t('Storage used')}</StorageUsed>
        </div>
      </div>

      <Group title={t('Profile')}>
        <label className="stacked">
          <span>{t('Name in Dispatch')}</span>
          <TextBox autoFocus value={fields.label} onChange={(e) => set({ label: e.target.value })} placeholder={shortName({ ...account, label: '' }, accounts)} />
        </label>
        <IconChoice
          label={t('Color')}
          className="account-colors"
          value={fields.color}
          options={COLORS.map((c) => [c.hue, t(c.name), <span style={{ background: hexOfHue(c.hue) }}>{fields.color === c.hue && <Check size={13} strokeWidth={3} />}</span>])}
          onChange={(color) => set({ color })}
        />
        <IconChoice
          label={t('Icon')}
          className="account-icons"
          style={{ '--mark': accountColor(shown) } as CSSProperties}
          value={fields.pictogram}
          options={PICTOGRAMS.map((p) => [p.id, t(p.name), <Pictogram id={p.id} />])}
          onChange={(pictogram) => set({ pictogram })}
        />
        <label className="stacked">
          <span>{t('Your name, as recipients see it')}</span>
          <TextBox value={fields.name} onChange={(e) => set({ name: e.target.value })} placeholder={t('None, just the address')} />
        </label>
        <label className="stacked">
          <span>{t('Signature')}</span>
          <TextArea rows={4} value={fields.signature} onChange={(e) => set({ signature: e.target.value })} placeholder={t('No signature')} />
        </label>
      </Group>

      {onMailbox && (
        <Group title={t('With the mail on the server')}>
          <div className="settings-buttons">
            {!account.via && (
              <button type="button" className="ghost" onClick={() => onMailbox('autoreply')}>
                {t('Auto-reply…')}
              </button>
            )}
            <button type="button" className="ghost" onClick={() => onMailbox('filters')}>
              {t('Filters')}
            </button>
          </div>
          {account.via && (
            <>
              <Hint>{t('Set its auto-reply, Outlook rules and tasks in Outlook on the web.')}</Hint>
              {account.sendsOnBehalf && <Hint>{t('Its messages go on its behalf, and their copies to your own Sent.')}</Hint>}
            </>
          )}
        </Group>
      )}

      {account.kind !== 'password' && !account.via && (
        <Group title={t('Connected to {provider}', { provider: ACCOUNT_KINDS[account.kind] })}>
          <Permissions account={account} />
        </Group>
      )}

      <Group title={t('Signing and encryption')}>
        <div className="stacked">
          <span>{t('Certificate (S/MIME)')}</span>
          <CertificateSettings account={account} onChanged={onCertificate} />
        </div>
        <div className="stacked">
          <span>{t('PGP key')}</span>
          <PgpSettings account={account} onChanged={onCertificate} />
        </div>
      </Group>

      {account.kind === 'microsoft' && !account.via && onChanged && <SharedMailboxes account={account} shared={shared} onChanged={onChanged} onOpen={onOpen} />}

      <div className="danger-zone">
        <button type="button" className="ghost danger" onClick={() => setRemoving(true)}>
          {t('Remove account')}
        </button>
        <span className="muted small">{t('Its mail stays on the server.')}</span>
      </div>
      {removing && (
        <Confirm
          title={t('Remove {address} from Dispatch?', { address: account.email })}
          detail={shared.length ? t('Its mail stays on the server. Its shared mailboxes go with it.') : t('Its mail stays on the server.')}
          confirm={t('Remove account')}
          cancel={t('Keep')}
          danger
          onConfirm={remove}
          onClose={() => setRemoving(false)}
        />
      )}
    </div>
  )
}

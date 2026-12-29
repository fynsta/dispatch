import { Plus, Send, Trash2 } from 'lucide-react'
import { useSavedWhileTyping } from './useSavedWhileTyping'
import { addressKey, isAddress } from '../../../server/text/addresses.ts'
import { accountName } from '../../../server/accounts/names.ts'
import { Action } from '../components/Action'
import { Group } from '../components/Controls'
import { TextArea, TextBox } from '../components/TextBox'
import { t } from '../i18n'
import type { SectionEntry } from './sections'
import type { Account, Identity } from '../../../server/api/accounts.ts'
import type { Settings } from '../../../server/api/settings.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { providerOf } from '../../../server/mail/providers.ts'

export const identitiesSection: SectionEntry = {
  id: 'identities',
  label: phrase('Send-as addresses'),
  icon: Send,
  find: [{ label: phrase('Send-as addresses'), also: 'aliases identities from' }],
}

type Changes = Pick<Settings, 'identities' | 'signatures'>
type Typed = Changes['identities'][string][number]

const hintFor = (account: Account) => {
  const { sendAs, exchange } = providerOf(account)
  return sendAs
    ? t('Gmail’s “Send mail as” addresses appear here. Add others in Gmail’s settings first.')
    : exchange
      ? t('A shared mailbox, or another address your mailbox has Send As or Send on Behalf rights to.')
      : t('An alias or another address your mail server accepts as the sender.')
}

const cleaned = ({ identities, signatures }: Changes): Changes => ({
  identities: Object.fromEntries(
    Object.entries(identities).map(([id, list]) => [
      id,
      list
        .map((i) => ({ name: i.name.trim(), email: addressKey(i.email) }))
        .filter((i, n, all) => isAddress(i.email) && all.findIndex((other) => other.email === i.email) === n),
    ]),
  ),
  signatures,
})

export function IdentitySettings({
  accounts,
  identities,
  settings,
  onSave,
}: {
  accounts: Account[]
  identities: Record<string, Identity[]>
  settings: Settings
  onSave: (changes: Changes, typedIn: Element | null) => void
}) {
  const [typed, setTyped] = useSavedWhileTyping<Changes>({ identities: settings.identities, signatures: settings.signatures }, cleaned, onSave)

  const relist = (id: string, change: (list: Typed[]) => Typed[]) => setTyped((all) => ({ ...all, identities: { ...all.identities, [id]: change(all.identities[id] ?? []) } }))
  const edit = (id: string, i: number, change: Partial<Typed>) => relist(id, (list) => list.map((one, j) => (j === i ? { ...one, ...change } : one)))
  const signature = (account: Account, email: string) => (
    <TextArea
      rows={2}
      aria-label={t('Signature for {email}', { email })}
      value={typed.signatures[`${account.id} ${email}`] ?? ''}
      onChange={(e) => setTyped((all) => ({ ...all, signatures: { ...all.signatures, [`${account.id} ${email}`]: e.target.value } }))}
      placeholder={t('Signature: the same as {email}’s', { email: account.email })}
    />
  )

  return (
    <div className="writing">
      <h2>{t('Send-as addresses')}</h2>

      {accounts.map((a) => {
        const found = (identities[a.id] ?? []).filter((i) => i.source === 'google' && i.email !== a.email)
        return (
          <Group key={a.id} title={accountName(a)} hint={hintFor(a)}>
            {found.map((i) => (
              <div key={i.email} className="identity-edit">
                <span className="identity-found">
                  {i.name ? `${i.name} <${i.email}>` : i.email} <span className="muted small">{t('from Gmail')}</span>
                </span>
                {signature(a, i.email)}
              </div>
            ))}
            {(typed.identities[a.id] ?? []).map((one, i) => (
              <div key={i} className="identity-edit">
                <TextBox value={one.name} onChange={(e) => edit(a.id, i, { name: e.target.value })} placeholder={a.name || t('Name')} aria-label={t('Name')} />
                <TextBox
                  value={one.email}
                  onChange={(e) => edit(a.id, i, { email: e.target.value })}
                  placeholder="address@example.com"
                  aria-label={t('Address')}
                  aria-invalid={Boolean(one.email.trim()) && !isAddress(one.email.trim())}
                  spellCheck={false}
                />
                <Action
                  icon={<Trash2 size={15} />}
                  label={one.email ? t('Remove {address}', { address: one.email }) : t('Remove address')}
                  tip={t('Remove')}
                  onClick={() => relist(a.id, (list) => list.filter((_, j) => j !== i))}
                />
                {isAddress(one.email.trim())
                  ? signature(a, addressKey(one.email))
                  : one.email.trim() && <p className="identity-note small">{t('Not an address yet, such as name@example.com, so it isn’t kept.')}</p>}
              </div>
            ))}
            <button className="settings-card-add" onClick={() => relist(a.id, (list) => [...list, { name: a.name, email: '' }])}>
              <Plus size={15} /> {t('Add address')}
            </button>
          </Group>
        )
      })}
    </div>
  )
}

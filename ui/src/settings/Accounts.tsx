import { AtSign,ChevronRight, Plus } from 'lucide-react'
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { AccountSettings, type SaveAccount } from './AccountSettings'
import { useSettingsUndo } from './undoing'
import { Back, Group } from '../components/Controls'
import { TextBox } from '../components/TextBox'
import type { SectionEntry } from './sections'
import { t } from '../i18n'
import { call, type ServerError } from '../api'
import { ACCOUNT_KINDS, accountDetail, accountName } from '../../../server/accounts/names.ts'
import { ServiceIcon, type Service } from './Services'
import { PastedCallback, startSignIn, useSignInEnd } from './Access'
import { HOSTS, type HostId } from '../../../server/accounts/services.ts'
import { AccountMark } from '../components/AccountMark'
import { WelcomeStart } from './Welcome'
import { useWork } from '../useWork'
import { phrase } from '../../../server/text/i18n.ts'
import { isAddress, mostOften, nameInAddress } from '../../../server/text/addresses.ts'
import type { Account, Discovery, NewAccount, Server, StartedSignIn } from '../../../server/api/accounts.ts'

export const accountsSection: SectionEntry = {
  id: 'accounts',
  label: phrase('Accounts'),
  icon: AtSign,
  find: [
    { label: phrase('Accounts'), also: 'add account email server password color name' },
    { label: phrase('Signing and encryption'), also: 'pgp s/mime certificate key' },
    { label: phrase('Signature') },
  ],
}

type Step =
  | { name: 'list' }
  | { name: 'email' }
  | { name: 'oauth'; email: string; provider: 'google' | 'microsoft'; signIn?: StartedSignIn; error?: string }
  | { name: 'password'; email: string; discovery: Discovery }
  | { name: 'settings'; id: string }

const APP_PASSWORDS: Partial<Record<HostId, { name: string; heading: string; why: string; steps: string[]; shape: RegExp; example: string }>> = {
  icloud: {
    name: phrase('App-specific password'),
    heading: phrase('iCloud needs an app-specific password, not your Apple Account password'),
    why: phrase('Apple lets only its own apps use your Apple Account password. Other mail apps need an app-specific password.'),
    steps: [
      phrase('Sign in at account.apple.com, with your Apple Account.'),
      phrase('Open Sign-In and Security, then App-Specific Passwords.'),
      phrase('Make one named Dispatch, and paste it here.'),
    ],
    shape: /^[a-z]{4}-?[a-z]{4}-?[a-z]{4}-?[a-z]{4}$/i,
    example: 'abcd-efgh-ijkl-mnop',
  },
}

type Props = {
  accounts: Account[]
  start?: Extract<Step, { name: 'email' | 'settings' }>
  signatures?: Record<string, string>
  onSave?: (accountId: string, ...saved: Parameters<SaveAccount>) => void
  onMailbox?: (accountId: string, sheet: 'autoreply' | 'filters') => void
  onChanged: () => void
  onCertificate?: () => void
}

export function Accounts({ accounts, start, signatures = {}, onSave = () => {}, onMailbox, onChanged, onCertificate }: Props) {
  const [step, setStep] = useState<Step>(start ?? (accounts.length ? { name: 'list' } : { name: 'email' }))
  const { cannotUndo } = useSettingsUndo()
  const work = useWork()
  const { busy, error } = work
  const [serversWrong, setServersWrong] = useState(false)

  const run = (task: () => Promise<void>) => {
    setServersWrong(false)
    work.run(() =>
      task().catch((e) => {
        if ((e as ServerError).servers) setServersWrong(true)
        throw e
      }),
    )
  }

  useSignInEnd(
    step.name === 'oauth' ? step.signIn?.state : undefined,
    async (accountId) => {
      if (accountId && step.name === 'oauth' && step.provider === 'google') {
        await Promise.allSettled([call('POST /api/accounts/:id/calendar', { id: accountId }), call('POST /api/accounts/:id/tasks', { id: accountId })])
      }
      finish(accountId)
    },
    (error) => step.name === 'oauth' && setStep({ ...step, signIn: undefined, error }),
  )

  function finish(accountId?: string) {
    if (accountId) void cannotUndo(Promise.resolve())
    onChanged()
    setStep(accountId ? { name: 'settings', id: accountId } : { name: 'list' })
  }

  function goTo(step: Step) {
    work.setError(null)
    setServersWrong(false)
    setStep(step)
  }

  const leave = () => goTo({ name: 'list' })
  const toEmail = () => goTo({ name: 'email' })
  const editing = step.name === 'settings' ? accounts.find((a) => a.id === step.id) : undefined
  const lookUp = (email: string) =>
    run(async () => {
      const discovery = await call('POST /api/discover', { email })
      setStep(discovery.kind === 'password' ? { name: 'password', email, discovery } : { name: 'oauth', email, provider: discovery.kind })
    })

  return (
    <div className="accounts">
      {step.name === 'list' && <AccountList accounts={accounts} onOpen={(id) => setStep({ name: 'settings', id })} onAdd={toEmail} />}

      {step.name === 'email' && (accounts.length ? <EmailStep busy={busy} onBack={leave} onSubmit={lookUp} /> : <WelcomeStep busy={busy} onSubmit={lookUp} />)}

      {step.name === 'oauth' && (
        <OAuthStep
          step={step}
          busy={busy}
          onBack={toEmail}
          onContinue={() =>
            run(async () => setStep({ ...step, signIn: await startSignIn({ provider: step.provider, email: step.email }), error: undefined }))
          }
        />
      )}

      {step.name === 'password' && (
        <PasswordStep step={step} ownName={mostOften(accounts.filter((a) => !a.via).map((a) => a.name))} busy={busy} serversWrong={serversWrong} onBack={toEmail} onSubmit={(fields) => run(async () => finish((await call('POST /api/accounts', fields)).id))} />
      )}

      {step.name === 'settings' &&
        (editing ? (
          <>
            <Back onClick={leave} />
            <AccountSettings
              key={editing.id}
              account={editing}
              accounts={accounts}
              signature={signatures[editing.id] ?? ''}
              onSave={(...saved) => onSave(editing.id, ...saved)}
              onMailbox={onMailbox && ((sheet) => onMailbox(editing.id, sheet))}
              onRemove={() => run(async () => (await cannotUndo(call('DELETE /api/accounts/:id', { id: editing.id })), onChanged(), leave()))}
              onChanged={onChanged}
              onOpen={(id) => setStep({ name: 'settings', id })}
              onCertificate={onCertificate}
            />
          </>
        ) : (
          <div className="empty empty-small">
            <span className="spinner" />
          </div>
        ))}

      {error && <div className="error">{error}</div>}
    </div>
  )
}

const syncsTasks = (account: Account) => (account.kind === 'password' ? account.calendar : account.tasks)

function AccountList({ accounts, onOpen, onAdd }: { accounts: Account[]; onOpen: (id: string) => void; onAdd: () => void }) {
  return (
    <>
      <h2>{t('Accounts')}</h2>
      <Group>
        {accounts.map((a) => (
          <AccountRow key={a.id} account={a} onOpen={() => onOpen(a.id)} />
        ))}
        <button className="settings-card-add" onClick={onAdd}>
          <Plus size={15} /> {t('Add account…')}
        </button>
      </Group>
    </>
  )
}

function AccountRow({ account, onOpen }: { account: Account; onOpen: () => void }) {
  return (
    <button className="account-row" onClick={onOpen}>
      <AccountMark account={account} large />
      <div>
        <div className="account-name">{accountName(account)}</div>
        <div className="muted small">
          {accountDetail(account, account.via ? t('Shared mailbox') : ACCOUNT_KINDS[account.kind])}
          {account.name && ` · ${account.name}`}
        </div>
      </div>
      <div className="account-uses">
        <span>{t('Mail')}</span>
        {account.calendar && <span>{t('Calendars')}</span>}
        {syncsTasks(account) && <span>{t('Tasks')}</span>}
      </div>
      <ChevronRight size={16} className="muted" />
    </button>
  )
}

function useAddressForm(onSubmit: (email: string) => void) {
  const [email, setEmail] = useState('')
  return {
    field: { type: 'email', value: email, onChange: (e: ChangeEvent<HTMLInputElement>) => setEmail(e.target.value) },
    ready: isAddress(email.trim()),
    submit: (e: FormEvent) => (e.preventDefault(), onSubmit(email.trim())),
  }
}

function WelcomeStep({ busy, onSubmit }: { busy: boolean; onSubmit: (email: string) => void }) {
  const { field, ready, submit } = useAddressForm(onSubmit)
  return (
    <WelcomeStart
      field={{ ...field, 'aria-label': t('Your email address'), placeholder: t('you@example.com') }}
      action={t('Continue')}
      working={t('Looking it up…')}
      busy={busy}
      ready={ready}
      onSubmit={submit}
    />
  )
}

function EmailStep({ busy, onBack, onSubmit }: { busy: boolean; onBack: () => void; onSubmit: (email: string) => void }) {
  const { field, ready, submit } = useAddressForm(onSubmit)
  return (
    <form onSubmit={submit}>
      <Back onClick={onBack} />
      <h2>{t('Add an account')}</h2>
      <p className="muted">{t('Enter your email address.')}</p>
      <TextBox {...field} className="account-email-field" autoFocus placeholder={t('you@example.com')} />
      <button className="primary wide" disabled={busy || !ready}>
        {busy ? t('Looking it up…') : t('Continue')}
      </button>
    </form>
  )
}

function OAuthStep({ step, busy, onBack, onContinue }: { step: Extract<Step, { name: 'oauth' }>; busy: boolean; onBack: () => void; onContinue: () => void }) {
  const provider = ACCOUNT_KINDS[step.provider]
  return (
    <>
      <Back onClick={onBack} />
      <ServiceHead service={step.provider} email={step.email} />
      {step.signIn && !step.signIn.opened ? (
        <PastedCallback signIn={step.signIn} provider={provider} />
      ) : step.signIn ? (
        <p className="muted">
          <span className="spinner inline" /> {t('Finish signing in with {provider} in your browser, then come back here.', { provider })}
        </p>
      ) : (
        <>
          <p className="muted">{t('Signs in with {provider} in your browser; Dispatch never sees your password.', { provider })}</p>
          {step.error && <div className="error">{step.error}</div>}
          <button className="primary wide" disabled={busy} onClick={onContinue}>
            {t('Continue with {provider}', { provider })}
          </button>
        </>
      )}
    </>
  )
}

function ServerFields({ protocol, server, onChange }: { protocol: string; server: Server; onChange: (server: Server) => void }) {
  return (
    <div className="account-server">
      <label>
        <span>{t('{protocol} server', { protocol })}</span>
        <TextBox value={server.host} onChange={(e) => onChange({ ...server, host: e.target.value })} />
      </label>
      <label className="account-server-port">
        <span>{t('Port')}</span>
        <TextBox value={server.port} inputMode="numeric" onChange={(e) => onChange({ ...server, port: Number(e.target.value) || 0 })} />
      </label>
    </div>
  )
}

type PasswordProps = { step: Extract<Step, { name: 'password' }>; ownName: string; busy: boolean; serversWrong: boolean; onBack: () => void; onSubmit: (fields: NewAccount) => void }

function PasswordStep({ step, ownName, busy, serversWrong, onBack, onSubmit }: PasswordProps) {
  const prefilled = ownName || nameInAddress(step.email)
  const [name, setName] = useState(prefilled)
  const [password, setPassword] = useState('')
  const [username, setUsername] = useState('')
  const [imap, setImap] = useState(step.discovery.imap)
  const [smtp, setSmtp] = useState(step.discovery.smtp)
  const [serversShown, setServersShown] = useState(!step.discovery.found)
  const [blurred, setBlurred] = useState(false)
  useEffect(() => {
    if (serversWrong) setServersShown(true)
  }, [serversWrong])
  const { note, service } = step.discovery
  const hostName = service?.name ?? t('This host')
  const app = note && service ? APP_PASSWORDS[service.id] : undefined
  const notAppPassword = Boolean(app && blurred && password.trim() && !app.shape.test(password.trim()))
  const link = note?.url && (
    <a href={note.url} target="_blank" rel="noreferrer">
      {t('Open {site}', { site: new URL(note.url).hostname })}
    </a>
  )
  const submit = (e: FormEvent) => (e.preventDefault(), onSubmit({ email: step.email, name, username, password, imap, smtp }))
  return (
    <form onSubmit={submit}>
      <Back onClick={onBack} />
      <ServiceHead service={step.discovery.service?.id ?? 'other'} email={step.email} />
      <label className="stacked">
        <span>{t('Your name, as recipients see it')}</span>
        <TextBox autoFocus={!prefilled} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {note && (
        <section className="app-password" aria-label={t('Which password')}>
          <h3>{app ? t(app.heading) : t('{service} needs an app password, not your usual one', { service: hostName })}</h3>
          <p>
            {app
              ? t(app.why)
              : t('{service} doesn’t accept its website password in mail apps. Make an app password for Dispatch.', { service: hostName })}
          </p>
          {app ? (
            <ol>
              {app.steps.map((s) => (
                <li key={s}>{t(s)}</li>
              ))}
            </ol>
          ) : (
            <p>{note.note}</p>
          )}
          {link}
        </section>
      )}
      <label className="stacked">
        <span>{app ? t(app.name) : note ? t('App password') : t('Password')}</span>
        <TextBox
          type="password"
          autoFocus={Boolean(prefilled)}
          value={password}
          placeholder={app?.example.replace(/[a-z]/g, 'x')}
          aria-invalid={notAppPassword || undefined}
          onChange={(e) => setPassword(e.target.value)}
          onBlur={() => setBlurred(true)}
        />
      </label>
      {notAppPassword && app && <p className="small password-warning">{t('That isn’t an app-specific password: four groups of four letters, like {example}.', { example: app.example })}</p>}
      <details open={serversShown} onToggle={(e) => setServersShown(e.currentTarget.open)}>
        <summary>{step.discovery.found ? t('Server settings (found automatically)') : t('Server settings — check them against your provider’s help page')}</summary>
        <ServerFields protocol="IMAP" server={imap} onChange={setImap} />
        <ServerFields protocol="SMTP" server={smtp} onChange={setSmtp} />
        <label className="stacked">
          <span>{t('Username, if not the address')}</span>
          <TextBox value={username} onChange={(e) => setUsername(e.target.value)} placeholder={step.email} />
        </label>
      </details>
      <button className="primary wide" disabled={busy || !password}>
        {busy ? t('Checking…') : t('Add account')}
      </button>
    </form>
  )
}

const ServiceHead = ({ service, email }: { service: Service; email: string }) => (
  <div className="service-head">
    <ServiceIcon service={service} />
    <h2>{email}</h2>
    <span className="muted small">{service === 'other' ? t('Mail over IMAP') : service === 'google' || service === 'microsoft' ? ACCOUNT_KINDS[service] : HOSTS[service].name}</span>
  </div>
)

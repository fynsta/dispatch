import { ArrowLeft, ArrowRight, ChevronRight, Plus } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { AccountSettings, type AccountChanges } from './AccountSettings'
import { phrase, t } from './i18n'
import { accountName, api, type Account } from './api'
import { ServiceIcon, SERVICE_NAMES, type Service } from './Services'
import { AccountBadge } from './Sidebar'
import { WelcomeArt } from './Welcome'

type Server = { host: string; port: number }
/**
 * `note`: what the host takes in place of its usual password, such as an app password (`appPassword`), and where to make
 * it. `service`: who the host is, if Dispatch knows it.
 */
type Discovery = {
  kind: Account['kind']
  imap: Server
  smtp: Server
  found?: boolean
  note?: { note: string; url?: string; appPassword?: boolean }
  service?: { id: Service; name: string }
}
type Step =
  | { name: 'list' }
  | { name: 'email' }
  | { name: 'oauth'; email: string; provider: 'google' | 'microsoft'; state?: string; error?: string }
  | { name: 'password'; email: string; discovery: Discovery }
  | { name: 'settings'; id: string }

/**
 * The steps to make an app password where Dispatch knows them, and the shape one has, so a password that isn't one is
 * pointed out before the host refuses it. iCloud's is four groups of four letters, shown with dashes.
 */
const APP_PASSWORDS: Partial<Record<Service, { name: string; heading: string; why: string; steps: string[]; shape: RegExp; example: string }>> = {
  icloud: {
    name: phrase('App-specific password'),
    heading: phrase('iCloud needs an app-specific password, not your Apple Account password'),
    why: phrase(
      'Apple lets only its own apps sign in with your Apple Account password. Every other mail app, Outlook and Thunderbird included, signs in with an app-specific password you make for it.',
    ),
    steps: [
      phrase('Sign in at account.apple.com, with your Apple Account.'),
      phrase('Open Sign-In and Security, then App-Specific Passwords.'),
      phrase('Make one named Dispatch, and paste it here.'),
    ],
    shape: /^[a-z]{4}-?[a-z]{4}-?[a-z]{4}-?[a-z]{4}$/i,
    example: 'abcd-efgh-ijkl-mnop',
  },
}

const PROVIDER = { google: 'Google', microsoft: 'Microsoft' }
const KIND = { google: 'Google', microsoft: 'Microsoft', password: 'IMAP' }

type Props = {
  accounts: Account[]
  /** Where it opens: adding an account, or one account's settings; else the list of them. */
  start?: Extract<Step, { name: 'email' | 'settings' }>
  signatures?: Record<string, string>
  onSave?: (accountId: string, changes: AccountChanges) => void
  /** Opens the account's auto-reply or filters. */
  onMailbox?: (accountId: string, sheet: 'autoreply' | 'filters') => void
  onChanged: () => void
}

/**
 * The accounts and each one's settings, in Settings, and the first account before there is any. Adds an account from
 * just its address: Google and Microsoft sign in in the browser, other hosts take a password; its settings follow, to name it.
 */
export function Accounts({ accounts, start, signatures = {}, onSave = () => {}, onMailbox, onChanged }: Props) {
  const [step, setStep] = useState<Step>(start ?? (accounts.length ? { name: 'list' } : { name: 'email' }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // A server that isn't there or doesn't answer opens the server settings, to check them.
  const [serversWrong, setServersWrong] = useState(false)

  async function run(work: () => Promise<void>) {
    setBusy(true)
    setError('')
    setServersWrong(false)
    try {
      await work()
    } catch (e) {
      setError((e as Error).message)
      if ((e as { servers?: boolean }).servers) setServersWrong(true)
    } finally {
      setBusy(false)
    }
  }

  // Waits for the browser sign-in to come back to the app.
  useEffect(() => {
    if (step.name !== 'oauth' || !step.state) return
    const timer = setInterval(async () => {
      const { status, error, accountId } = await api<{ status: string; error?: string; accountId?: string }>(`oauth/${step.state}`)
      if (status === 'waiting') return
      clearInterval(timer)
      if (status === 'done') {
        // Google was asked for everything at once, so what it allowed shows at once: a refusal of one leaves it for Calendars or Tasks to ask again.
        if (accountId && step.provider === 'google') {
          await Promise.allSettled([api(`accounts/${accountId}/calendar`, {}), api(`accounts/${accountId}/tasks`, {})])
        }
        finish(accountId)
      } else setStep({ ...step, state: undefined, error: error ?? t('The sign-in did not finish.') })
    }, 1200)
    return () => clearInterval(timer)
  }, [step])

  function finish(accountId?: string) {
    onChanged()
    setStep(accountId ? { name: 'settings', id: accountId } : { name: 'list' })
  }

  const back = accounts.length ? () => setStep({ name: 'list' }) : undefined
  const leave = () => setStep({ name: 'list' })
  const editing = step.name === 'settings' ? accounts.find((a) => a.id === step.id) : undefined

  return (
    <div className="accounts">
      {step.name === 'list' && (
        <>
          <h2>{t('Accounts')}</h2>
          <div className="settings-card">
            {accounts.map((a) => (
              <button key={a.id} className="account-row" onClick={() => setStep({ name: 'settings', id: a.id })}>
                <AccountBadge account={a} large />
                <div>
                  <div className="account-name">{accountName(a)}</div>
                  <div className="muted small">
                    {a.label ? `${a.email} · ` : ''}
                    {KIND[a.kind]}
                    {a.name && ` · ${a.name}`}
                  </div>
                </div>
                <div className="account-uses">
                  <span>{t('Mail')}</span>
                  {a.calendar && <span>{t('Calendars')}</span>}
                  {(a.kind === 'password' ? a.calendar : a.tasks) && <span>{t('Tasks')}</span>}
                </div>
                <ChevronRight size={16} className="muted" />
              </button>
            ))}
            <button className="settings-card-add" onClick={() => setStep({ name: 'email' })}>
              <Plus size={15} /> {t('Add account')}
            </button>
          </div>
        </>
      )}

      {step.name === 'email' && (
        <EmailStep
          welcome={!accounts.length}
          busy={busy}
          onBack={back}
          onSubmit={(email) =>
            run(async () => {
              const discovery = await api<Discovery>('discover', { email })
              setStep(discovery.kind === 'password' ? { name: 'password', email, discovery } : { name: 'oauth', email, provider: discovery.kind })
            })
          }
        />
      )}

      {step.name === 'oauth' && (
        <>
          <Back onClick={() => setStep({ name: 'email' })} />
          <ServiceHead service={step.provider} email={step.email} />
          {step.state ? (
            <p className="muted">
              <span className="spinner inline" /> {t('Finish signing in with {provider} in your browser, then come back here.', { provider: PROVIDER[step.provider] })}
            </p>
          ) : (
            <>
              <p className="muted">
                {t('This address signs in with {provider}. Your browser opens their sign-in page; Dispatch never sees your password.', { provider: PROVIDER[step.provider] })}
              </p>
              {step.error && <div className="error">{step.error}</div>}
              <button
                className="primary wide"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const { state } = await api<{ state: string }>('oauth', { provider: step.provider, email: step.email })
                    setStep({ ...step, state, error: undefined })
                  })
                }
              >
                {t('Continue with {provider}', { provider: PROVIDER[step.provider] })}
              </button>
            </>
          )}
        </>
      )}

      {step.name === 'password' && (
        <PasswordStep step={step} busy={busy} serversWrong={serversWrong} onBack={() => setStep({ name: 'email' })} onSubmit={(fields) => run(async () => finish((await api<Account>('accounts', fields)).id))} />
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
              onSave={(changes) => onSave(editing.id, changes)}
              onMailbox={onMailbox && ((sheet) => onMailbox(editing.id, sheet))}
              onRemove={() => run(async () => (await api(`accounts/${editing.id}`, undefined, 'DELETE'), onChanged(), leave()))}
            />
          </>
        ) : (
          // A new account shows once the list of them has been asked for again.
          <div className="empty small-empty">
            <span className="spinner" />
          </div>
        ))}

      {error && <div className="error">{error}</div>}
    </div>
  )
}

function EmailStep({ welcome, busy, onBack, onSubmit }: { welcome: boolean; busy: boolean; onBack?: () => void; onSubmit: (email: string) => void }) {
  const [email, setEmail] = useState('')
  const submit = (e: FormEvent) => (e.preventDefault(), onSubmit(email.trim()))
  // The first time, the drawing and the address alone: everything else is said once Dispatch knows the host.
  if (welcome)
    return (
      <form className="welcome-start" onSubmit={submit}>
        <WelcomeArt />
        <div className="welcome-field">
          <input type="email" autoFocus aria-label={t('Your email address')} placeholder={t('you@example.com')} value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="go" aria-label={busy ? t('Looking it up…') : t('Continue')} title={t('Continue  ↵')} disabled={busy || !email.includes('@')}>
            {busy ? <span className="spinner inline" /> : <ArrowRight size={17} />}
          </button>
        </div>
      </form>
    )
  return (
    <form onSubmit={submit}>
      {onBack && <Back onClick={onBack} />}
      <h2>{t('Add an account')}</h2>
      <p className="muted">{t('Enter your email address. Dispatch finds out how to sign in.')}</p>
      <input className="big" type="email" autoFocus placeholder={t('you@example.com')} value={email} onChange={(e) => setEmail(e.target.value)} />
      <button className="primary wide" disabled={busy || !email.includes('@')}>
        {busy ? t('Looking it up…') : t('Continue')}
      </button>
    </form>
  )
}

type PasswordProps = { step: Extract<Step, { name: 'password' }>; busy: boolean; serversWrong: boolean; onBack: () => void; onSubmit: (fields: object) => void }

function PasswordStep({ step, busy, serversWrong, onBack, onSubmit }: PasswordProps) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [username, setUsername] = useState('')
  const [imap, setImap] = useState(step.discovery.imap)
  const [smtp, setSmtp] = useState(step.discovery.smtp)
  const [serversShown, setServersShown] = useState(!step.discovery.found)
  const [left, setLeft] = useState(false)
  useEffect(() => {
    if (serversWrong) setServersShown(true)
  }, [serversWrong])
  const { note, service } = step.discovery
  const hostName = service?.name ?? t('This host')
  const app = note?.appPassword ? APP_PASSWORDS[service?.id ?? 'other'] : undefined
  const unlike = Boolean(app && left && password.trim() && !app.shape.test(password.trim()))
  const link = note?.url && (
    <a href={note.url} target="_blank" rel="noreferrer">
      {t('Open {site}', { site: new URL(note.url).hostname })}
    </a>
  )
  const submit = (e: FormEvent) => (e.preventDefault(), onSubmit({ email: step.email, name, username, password, imap, smtp }))
  const server = (value: Server, update: (s: Server) => void, label: string) => (
    <div className="server">
      <label>
        <span>{t('{protocol} server', { protocol: label })}</span>
        <input value={value.host} onChange={(e) => update({ ...value, host: e.target.value })} />
      </label>
      <label className="port">
        <span>{t('Port')}</span>
        <input value={value.port} inputMode="numeric" onChange={(e) => update({ ...value, port: Number(e.target.value) || 0 })} />
      </label>
    </div>
  )
  return (
    <form onSubmit={submit}>
      <Back onClick={onBack} />
      <ServiceHead service={step.discovery.service?.id ?? 'other'} email={step.email} />
      <label className="stacked">
        <span>{t('Your name, as recipients see it')}</span>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {note?.appPassword && (
        <section className="app-password" aria-label={t('Which password')}>
          <h3>{app ? t(app.heading) : t('{service} needs an app password, not your usual one', { service: hostName })}</h3>
          <p>
            {app
              ? t(app.why)
              : t('{service} lets no mail app sign in with the password of its website, Outlook and Thunderbird included: each signs in with an app password you make for it.', { service: hostName })}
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
        <span>{app ? t(app.name) : note?.appPassword ? t('App password') : t('Password')}</span>
        <input
          type="password"
          value={password}
          placeholder={app?.example.replace(/[a-z]/g, 'x')}
          aria-invalid={unlike || undefined}
          onChange={(e) => setPassword(e.target.value)}
          onBlur={() => setLeft(true)}
        />
      </label>
      {unlike && app && <p className="small password-warning">{t('That doesn’t look like an app-specific password, which is four groups of four letters, like {example}.', { example: app.example })}</p>}
      {note && !note.appPassword && (
        <p className="muted small password-note">
          {note.note}
          {link && <> {link}</>}
        </p>
      )}
      <details open={serversShown} onToggle={(e) => setServersShown(e.currentTarget.open)}>
        <summary>{step.discovery.found ? t('Server settings (found automatically)') : t('Server settings — check them against your provider’s help page')}</summary>
        {server(imap, setImap, 'IMAP')}
        {server(smtp, setSmtp, 'SMTP')}
        <label className="stacked">
          <span>{t('Username, if not the address')}</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder={step.email} />
        </label>
      </details>
      <button className="primary wide" disabled={busy || !password}>
        {busy ? t('Checking…') : t('Add account')}
      </button>
    </form>
  )
}

/** The service the address belongs to, by its mark and name, over the address. */
const ServiceHead = ({ service, email }: { service: Service; email: string }) => (
  <div className="service-head">
    <ServiceIcon service={service} />
    <h2>{email}</h2>
    <span className="muted small">{service === 'other' ? t('Mail over IMAP') : SERVICE_NAMES[service]}</span>
  </div>
)

const Back = ({ onClick }: { onClick: () => void }) => (
  <button type="button" className="back" onClick={onClick}>
    <ArrowLeft size={16} /> {t('Back')}
  </button>
)

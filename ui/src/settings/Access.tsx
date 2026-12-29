import { Check, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call } from '../api'
import { browse } from '../browser'
import { t } from '../i18n'
import { TextBox } from '../components/TextBox'
import { useWork } from '../useWork'
import type { Account, Permission, SignInAsked, StartedSignIn } from '../../../server/api/accounts.ts'
import { ACCOUNT_KINDS } from '../../../server/accounts/names.ts'

export function useSignInEnd(waiting: string | undefined, onDone: (accountId?: string) => void, onFailed: (error: string) => void) {
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(async () => {
      const { status, error, accountId } = await call('GET /api/oauth/:state', { state: waiting })
      if (status === 'waiting') return
      clearInterval(timer)
      if (status === 'done') onDone(accountId)
      else onFailed(error ?? t('The sign-in did not finish.'))
    }, 1200)
    return () => clearInterval(timer)
  }, [waiting])
}

export async function startSignIn(asked: SignInAsked): Promise<StartedSignIn> {
  const signIn = await call('POST /api/oauth', asked)
  if (!signIn.opened) browse(signIn.url)
  return signIn
}

export function PastedCallback({ signIn, provider }: { signIn: StartedSignIn; provider: string }) {
  const [page, setPage] = useState(signIn.url)
  const [address, setAddress] = useState('')
  const { busy, error, run } = useWork()
  const finish = () =>
    run(async () => {
      const { next } = await call('POST /api/oauth/:state/callback', { state: signIn.state }, { address })
      if (!next) return
      setPage(next)
      setAddress('')
      browse(next)
    })
  return (
    <div className="pasted-callback">
      <p className="muted small">
        {t('Sign in with {provider} in the new tab, then paste the address of the page that doesn’t load.', { provider })}{' '}
        <a href={page} target="_blank" rel="noopener noreferrer">
          {t('Open the sign-in page')}
        </a>
      </p>
      <div className="pasted-callback-field">
        <TextBox
          autoFocus
          spellCheck={false}
          aria-label={t('Address of the page that doesn’t load')}
          placeholder="http://127.0.0.1…"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && address.trim() && !busy && (e.preventDefault(), finish())}
        />
        <button type="button" className="primary" disabled={busy || !address.trim()} onClick={finish}>
          {t('Continue')}
        </button>
      </div>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function useSignInAgain(account: Account, onDone: () => void) {
  const [state, setState] = useState<{ waiting?: StartedSignIn; asking?: string[]; error?: string }>({})
  useSignInEnd(state.waiting?.state, () => (onDone(), setState({})), (error) => setState({ error }))

  async function ask(permissions: string[]) {
    if (account.kind === 'password') return
    try {
      setState({ waiting: await startSignIn({ provider: account.kind, email: account.email, ask: permissions }), asking: permissions })
    } catch (e) {
      setState({ error: (e as Error).message })
    }
  }

  const pasting = state.waiting && !state.waiting.opened && <PastedCallback signIn={state.waiting} provider={ACCOUNT_KINDS[account.kind]} />
  return { ...state, ask, pasting }
}

export function AllowAccess({ account, permission, hint, onAllowed }: { account: Account; permission: string | undefined; hint?: string; onAllowed: () => void }) {
  const { waiting, error, ask, pasting } = useSignInAgain(account, onAllowed)
  const provider = ACCOUNT_KINDS[account.kind]
  return (
    <div className="allow-access">
      <p className="muted small">
        {hint ?? t('Sign in to {provider} again to allow it.', { provider })}
        {account.kind === 'microsoft' && ` ${t('At work or school, an admin may need to approve it.')}`}
      </p>
      <button type="button" className="primary" onClick={() => ask(permission ? [permission] : [])} disabled={Boolean(waiting)}>
        {waiting ? t('Waiting for {provider}…', { provider }) : t('Sign in to {provider} again', { provider })}
      </button>
      {pasting}
      {error && <p className="error small">{error}</p>}
    </div>
  )
}

export function Permissions({ account }: { account: Account }) {
  const [permissions, setPermissions] = useState<Permission[] | null>(null)
  const [failed, setFailed] = useState('')
  const load = () =>
    call('GET /api/accounts/:id/permissions', { id: account.id })
      .then((p) => (setPermissions(p), setFailed('')))
      .catch((e) => setFailed(e.message))
  useEffect(() => void load(), [account.id])
  const { waiting, asking, error, ask, pasting } = useSignInAgain(account, load)
  const provider = ACCOUNT_KINDS[account.kind]
  const askButton = (ids: string[], label: string, className: string, tip?: string) => (
    <button type="button" className={className} onClick={() => ask(ids)} disabled={Boolean(waiting)} title={tip}>
      {waiting && asking?.join() === ids.join() ? t('Waiting for {provider}…', { provider }) : label}
    </button>
  )

  if (failed) return <p className="error small">{failed}</p>
  if (!permissions) return <span className="spinner" />
  const missing = permissions.filter((p) => !p.granted)
  const allowed = permissions.length - missing.length
  return (
    <div className="permissions">
      <div className="permissions-head">
        <span className="muted small">{missing.length ? t('{n} of {total} allowed', { n: allowed, total: permissions.length }) : t('Everything is allowed.')}</span>
        {missing.length > 1 &&
          askButton(
            missing.map((p) => p.id),
            t('Allow everything'),
            'primary',
            t('Ask {provider} for all of them at once', { provider }),
          )}
      </div>
      <ul>
        {permissions.map((p) => (
          <li key={p.id} className={p.granted ? 'granted' : 'missing'}>
            {p.granted ? <Check size={14} aria-label={t('Allowed')} /> : <X size={14} aria-label={t('Not allowed')} />}
            <span title={p.scopes.join('\n')}>
              {p.what}
              {!p.granted && p.admin && <span className="muted small"> · {t('only your organization’s admin can allow it')}</span>}
            </span>
            {!p.granted && askButton([p.id], t('Ask'), 'ghost small', t('Ask {provider} for this', { provider }))}
          </li>
        ))}
      </ul>
      {missing.length > 0 && account.kind === 'microsoft' && <p className="muted small hint">{t('At work or school, your organization’s admin decides; Microsoft offers to ask them.')}</p>}
      {pasting}
      {error && <p className="error small">{error}</p>}
    </div>
  )
}

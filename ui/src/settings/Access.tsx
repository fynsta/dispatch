import { Check, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call, type Account, type Permission } from '../api'
import { t } from '../i18n'

/*
 * What Google or Microsoft allows an account besides its mail (see server/accounts/oauth.ts), and signing in again for what it
 * doesn't: an account added before Dispatch asked for it, one whose owner unticked it, or one whose organisation's admin
 * approved mail and not the rest. What lacks a permission says so when it is used.
 */

const PROVIDER = { google: 'Google', microsoft: 'Microsoft', password: '' }

/** Signs in again, in the browser, asking for the permissions `ask` names; `onDone` once that sign-in is done. */
function useSignInAgain(account: Account, onDone: () => void) {
  // `asking`: the permissions the sign-in that is `waiting` asks for.
  const [state, setState] = useState<{ waiting?: string; asking?: string[]; error?: string }>({})

  useEffect(() => {
    const { waiting } = state
    if (!waiting) return
    const timer = setInterval(async () => {
      const { status, error } = await call('GET /api/oauth/:state', { state: waiting })
      if (status === 'waiting') return
      clearInterval(timer)
      if (status === 'done') onDone()
      setState(status === 'done' ? {} : { error: error ?? t('The sign-in did not finish.') })
    }, 1200)
    return () => clearInterval(timer)
  }, [state.waiting])

  async function ask(permissions: string[]) {
    if (account.kind === 'password') return
    try {
      const { state: waiting } = await call('POST /api/oauth', { provider: account.kind, email: account.email, ask: permissions })
      setState({ waiting, asking: permissions })
    } catch (e) {
      setState({ error: (e as Error).message })
    }
  }

  return { ...state, ask }
}

/** Offers to sign in again for `permission`, where what was asked for needs it. A work account's organisation may have to approve it first. */
export function AllowAccess({ account, permission = 'settings', onAllowed }: { account: Account; permission?: string; onAllowed: () => void }) {
  const { waiting, error, ask } = useSignInAgain(account, onAllowed)
  const provider = PROVIDER[account.kind]
  return (
    <div className="allow-access">
      <p className="muted small">
        {account.kind === 'microsoft'
          ? t('Signing in to {provider} again asks for it. At work or school, an admin may need to approve it.', { provider })
          : t('Signing in to {provider} again asks for it.', { provider })}
      </p>
      <button type="button" className="primary" onClick={() => ask([permission])} disabled={Boolean(waiting)}>
        {waiting ? t('Waiting for {provider}…', { provider }) : t('Sign in to {provider} again', { provider })}
      </button>
      {error && <p className="error small">{error}</p>}
    </div>
  )
}

/** What the account may do besides reading its mail, as its account's settings list it, and a way to ask for what it may not. */
export function Permissions({ account }: { account: Account }) {
  const [permissions, setPermissions] = useState<Permission[] | null>(null)
  const [failed, setFailed] = useState('')
  const load = () =>
    call('GET /api/accounts/:id/permissions', { id: account.id })
      .then((p) => (setPermissions(p), setFailed('')))
      .catch((e) => setFailed(e.message))
  useEffect(() => void load(), [account.id])
  const { waiting, asking, error, ask } = useSignInAgain(account, load)
  const provider = PROVIDER[account.kind]
  /** A button that asks for `ids`, which says so while that sign-in waits. */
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
            {/* Hovering names the scopes, as the provider's consent page and an admin's approval do. */}
            <span title={p.scopes.join('\n')}>
              {p.what}
              {!p.granted && p.admin && <span className="muted small"> · {t('only your organisation’s admin can allow it')}</span>}
            </span>
            {!p.granted && askButton([p.id], t('Ask'), 'ghost small', t('Ask {provider} for this', { provider }))}
          </li>
        ))}
      </ul>
      {missing.length > 0 && account.kind === 'microsoft' && <p className="muted small hint">{t('At work or school, your organisation’s admin decides; Microsoft offers to ask them.')}</p>}
      {error && <p className="error small">{error}</p>}
    </div>
  )
}

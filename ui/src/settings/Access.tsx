import { Check, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call } from '../api'
import { t } from '../i18n'
import type { Account, Permission } from '../../../server/api/accounts.js'
import { ACCOUNT_KINDS } from '../../../server/accounts/names.ts'

/*
 * The permissions Google or Microsoft granted an account beyond mail (see server/accounts/oauth.ts), and signing in
 * again to get the missing ones. A permission can be missing because the account predates the request, the user
 * unticked it, or an organisation admin approved only mail. A feature that lacks its permission says so when used.
 */

/** Waits for the browser sign-in `waiting` (from POST /api/oauth) to end: `onDone` with the account it saved, else `onFailed` with why. */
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

/** Starts a browser sign-in for the permissions passed to `ask`, and calls `onDone` once it succeeds. */
function useSignInAgain(account: Account, onDone: () => void) {
  // `asking` holds the permissions requested by the sign-in that is `waiting`.
  const [state, setState] = useState<{ waiting?: string; asking?: string[]; error?: string }>({})
  useSignInEnd(state.waiting, () => (onDone(), setState({})), (error) => setState({ error }))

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

/**
 * Offers to sign in again for `permission`, as the server's refusal names it (mail alone without one). A work account's
 * organisation may have to approve it first.
 */
export function AllowAccess({ account, permission, onAllowed }: { account: Account; permission: string | undefined; onAllowed: () => void }) {
  const { waiting, error, ask } = useSignInAgain(account, onAllowed)
  const provider = ACCOUNT_KINDS[account.kind]
  return (
    <div className="allow-access">
      <p className="muted small">
        {account.kind === 'microsoft'
          ? t('Signing in to {provider} again asks for it. At work or school, an admin may need to approve it.', { provider })
          : t('Signing in to {provider} again asks for it.', { provider })}
      </p>
      <button type="button" className="primary" onClick={() => ask(permission ? [permission] : [])} disabled={Boolean(waiting)}>
        {waiting ? t('Waiting for {provider}…', { provider }) : t('Sign in to {provider} again', { provider })}
      </button>
      {error && <p className="error small">{error}</p>}
    </div>
  )
}

/** Lists what the account may do besides reading mail, with a way to request each missing permission. */
export function Permissions({ account }: { account: Account }) {
  const [permissions, setPermissions] = useState<Permission[] | null>(null)
  const [failed, setFailed] = useState('')
  const load = () =>
    call('GET /api/accounts/:id/permissions', { id: account.id })
      .then((p) => (setPermissions(p), setFailed('')))
      .catch((e) => setFailed(e.message))
  useEffect(() => void load(), [account.id])
  const { waiting, asking, error, ask } = useSignInAgain(account, load)
  const provider = ACCOUNT_KINDS[account.kind]
  /** A button requesting `ids`; it shows the waiting label while that sign-in is pending. */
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
            {/* The tooltip lists the OAuth scopes, which an admin sees on the provider's approval page. */}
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

import { Check, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, type Account, type Permission } from './api'

/*
 * What Google or Microsoft allows an account besides its mail (see server/oauth.js), and signing in again for what it
 * doesn't: an account added before Dispatch asked for it, one whose owner unticked it, or one whose organisation's admin
 * approved mail and not the rest. What lacks a permission says so when it is used.
 */

const PROVIDER = { google: 'Google', microsoft: 'Microsoft', password: '' }

/** Signs in again, in the browser, asking for the permissions `ask` names; `onDone` once that sign-in is done. */
function useSignInAgain(account: Account, onDone: () => void) {
  const [state, setState] = useState<{ waiting?: string; error?: string }>({})

  useEffect(() => {
    if (!state.waiting) return
    const timer = setInterval(async () => {
      const { status, error } = await api<{ status: string; error?: string }>(`oauth/${state.waiting}`)
      if (status === 'waiting') return
      clearInterval(timer)
      if (status === 'done') onDone()
      setState(status === 'done' ? {} : { error: error ?? 'The sign-in did not finish.' })
    }, 1200)
    return () => clearInterval(timer)
  }, [state.waiting])

  async function ask(permissions: string[]) {
    try {
      const { state: waiting } = await api<{ state: string }>('oauth', { provider: account.kind, email: account.email, ask: permissions })
      setState({ waiting })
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
        Signing in to {provider} again asks for it.
        {account.kind === 'microsoft' && ' At work or school, your organisation’s admin may have to approve it first.'}
      </p>
      <button type="button" className="primary" onClick={() => ask([permission])} disabled={Boolean(waiting)}>
        {waiting ? `Waiting for ${provider}…` : `Sign in to ${provider} again`}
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
    api<Permission[]>(`accounts/${account.id}/permissions`)
      .then((p) => (setPermissions(p), setFailed('')))
      .catch((e) => setFailed(e.message))
  useEffect(() => void load(), [account.id])
  const { waiting, error, ask } = useSignInAgain(account, load)
  const provider = PROVIDER[account.kind]

  if (failed) return <p className="error small">{failed}</p>
  if (!permissions) return <span className="spinner" />
  const missing = permissions.filter((p) => !p.granted)
  return (
    <div className="permissions">
      <ul>
        {permissions.map((p) => (
          <li key={p.id} className={p.granted ? 'granted' : 'missing'}>
            {p.granted ? <Check size={14} aria-label="Allowed" /> : <X size={14} aria-label="Not allowed" />}
            <span>
              {p.what}
              {!p.granted && p.admin && <span className="muted small"> · only your organisation’s admin can allow it</span>}
            </span>
          </li>
        ))}
      </ul>
      {missing.length > 0 && (
        <>
          <button type="button" className="ghost" onClick={() => ask(missing.map((p) => p.id))} disabled={Boolean(waiting)}>
            {waiting ? `Waiting for ${provider}…` : `Ask ${provider} again`}
          </button>
          {account.kind === 'microsoft' && <p className="muted small hint">At work or school, your organisation’s admin decides; Microsoft offers to ask them.</p>}
        </>
      )}
      {error && <p className="error small">{error}</p>}
    </div>
  )
}

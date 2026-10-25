import { useEffect, useState, type KeyboardEvent } from 'react'
import { api, type ServerState } from '../api'
import { t, tn } from '../i18n'
import { computer } from '../platform'
import { Hint } from './Settings'

/**
 * Settings → Dispatch server: linking this Mac to a Dispatch server of the user's own, by its address and token, and
 * then whether it answers, what it holds and what waits here for it, and unlinking. See server/link.js.
 */
export function ServerSettings() {
  const [state, setState] = useState<ServerState | null>(null)
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stuck, setStuck] = useState(false) // unlinking found no server to take back what it runs
  // The public address as typed, and whether a Dispatch server answered at the one saved.
  const [address, setAddress] = useState<string | null>(null)
  const [answers, setAnswers] = useState<boolean | null>(null)
  const [changing, setChanging] = useState(false) // the public address's field shows though one is set

  // What it says changes as the Mac hands over and the server answers, so it is asked again while it shows.
  useEffect(() => {
    const ask = () => api<ServerState>('server').then(setState).catch(() => {})
    ask()
    const timer = setInterval(ask, 5_000)
    return () => clearInterval(timer)
  }, [])

  async function link() {
    if (!url.trim() || !token.trim()) return
    setBusy(true)
    setError(null)
    try {
      setState(await api<ServerState>('server', { url, token }))
      setUrl('')
      setToken('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function unlink(anyway = false) {
    setBusy(true)
    setError(null)
    try {
      setState(await api<ServerState>(`server${anyway ? '?anyway=1' : ''}`, undefined, 'DELETE'))
      setStuck(false)
    } catch (e) {
      setError((e as Error).message)
      setStuck(true)
    } finally {
      setBusy(false)
    }
  }

  /** Saves the address people outside reach the server by, or takes it away with ''. */
  async function savePublic(value: string) {
    setBusy(true)
    setError(null)
    try {
      const saved = await api<{ public: string | null; answers: boolean | null }>('server/public', { address: value }, 'PUT')
      setState((s) => (s?.linked ? { ...s, public: saved.public } : s))
      setAnswers(saved.answers)
      setAddress(null)
      setChanging(false)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const onField = (e: KeyboardEvent) => e.key === 'Enter' && (e.preventDefault(), link())

  return (
    <div className="server-settings">
      <h2>{t('Dispatch server')}</h2>
      <Hint>
        {computer(t('Keeps snooze, send later, filters and booking links working while this Mac sleeps.'))}{' '}
        <a href="https://dispatch.fynnstarke.com/reference/server.html" target="_blank" rel="noreferrer">
          {t('How to set one up')}
        </a>
      </Hint>

      {state && !state.linked && (
        <>
          <label className="stacked">
            <span>{t('Address')}</span>
            <input value={url} placeholder="https://dispatch.example.com" spellCheck={false} autoComplete="off" onChange={(e) => setUrl(e.target.value)} onKeyDown={onField} />
          </label>
          <label className="stacked">
            <span>{t('Token')}</span>
            <input type="password" value={token} autoComplete="off" spellCheck={false} onChange={(e) => setToken(e.target.value)} onKeyDown={onField} />
          </label>
          <Hint>{t('On the server, cat /var/lib/dispatch/token shows the token; in Docker, docker compose exec dispatch cat /data/token.')}</Hint>
          <div className="server-actions">
            <button className="primary" disabled={busy || !url.trim() || !token.trim()} onClick={link}>
              {busy ? t('Linking…') : computer(t('Link this Mac'))}
            </button>
          </div>
        </>
      )}

      {state?.linked && (
        <>
          <p className="setting-status">{t('Linked to {host}.', { host: hostOf(state.url) })}</p>
          {state.reachable === false ? (
            <p className="setting-warning">
              {computer(t('It can’t be reached: {error} What you snooze or send later waits on this Mac until it answers.', { error: sentence(state.error ?? '') }))}
            </p>
          ) : (
            <p className="muted small">
              {tn(state.accounts, 'It holds {n} account', 'It holds {n} accounts')} · {tn(state.jobs, '{n} snooze, reminder or message to send', '{n} snoozes, reminders and messages to send')}
            </p>
          )}
          {state.waiting > 0 && <p className="muted small">{computer(tn(state.waiting, '{n} waits on this Mac to be handed over.', '{n} wait on this Mac to be handed over.'))}</p>}
          <div className="server-actions">
            <button className="ghost" disabled={busy} onClick={() => unlink()}>
              {t('Unlink')}
            </button>
            {stuck && (
              <button className="ghost" disabled={busy} onClick={() => unlink(true)}>
                {t('Unlink anyway')}
              </button>
            )}
          </div>
          <Hint>
            {computer(
              stuck
                ? t('Unlinking anyway leaves what the server runs, and your accounts, on it until you link again.')
                : t('Unlinking brings what the server runs back to this Mac, and takes your accounts off it.'),
            )}
          </Hint>
          <h3>{t('Booking links')}</h3>
          {state.public && !changing ? (
            <>
              <p className="setting-status">{t('People book at {address}.', { address: hostOf(state.public) })}</p>
              <div className="server-actions">
                <button className="ghost" disabled={busy} onClick={() => setChanging(true)}>
                  {t('Change')}
                </button>
                <button className="ghost" disabled={busy} onClick={() => savePublic('')}>
                  {t('Turn off')}
                </button>
              </div>
              {answers === false && <p className="setting-warning">{t('No Dispatch server answered there. People can’t book until it does.')}</p>}
              <Hint>{t('Turning it off closes every booking link at once.')}</Hint>
            </>
          ) : (
            <>
              <Hint>
                {state.public
                  ? computer(t('Only if people outside reach the server at another address than this Mac does.'))
                  : t('Booking links need the https:// address people outside reach this server at.')}
              </Hint>
              <div className="server-public">
                <input
                  aria-label={t('Public address')}
                  value={address ?? state.public ?? ''}
                  placeholder="https://dispatch.example.com"
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => setAddress(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && address !== null && (e.preventDefault(), savePublic(address))}
                />
                <button className="primary" disabled={busy || address === null || !address.trim()} onClick={() => address !== null && savePublic(address)}>
                  {t('Save')}
                </button>
                {changing && (
                  <button className="ghost" disabled={busy} onClick={() => (setChanging(false), setAddress(null))}>
                    {t('Cancel')}
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}

      {error && <p className="setting-warning">{error}</p>}
    </div>
  )
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)

import { useEffect, useState, type KeyboardEvent } from 'react'
import { api, type ServerState } from './api'
import { t, tn } from './i18n'
import { computer } from './platform'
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
        {computer(
          t('A server of your own, in Docker, that stays awake when this Mac sleeps: it wakes what you snooze, sends what waits to be sent later, brings back mail nobody answered, and runs mute and Dispatch’s own filters on new mail. This Mac hands it your accounts, with their passwords and sign-ins, and keeps reading and searching its own copy of your mail.'),
        )}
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
          <Hint>{t('The server keeps its token in /data/token: docker compose exec dispatch cat /data/token')}</Hint>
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
          <h3>{t('Public address')}</h3>
          <Hint>
            {computer(
              t('The https:// address people outside reach the server by, for booking time with you. It may differ from the one this Mac links to, such as a domain behind a reverse proxy. Without one, booking doesn’t show.'),
            )}
          </Hint>
          <div className="server-public">
            <input
              aria-label={t('Public address')}
              value={address ?? state.public ?? ''}
              placeholder="https://book.example.com"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setAddress(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && address !== null && (e.preventDefault(), savePublic(address))}
            />
            {address !== null && address.trim() !== (state.public ?? '') ? (
              <button className="primary" disabled={busy} onClick={() => savePublic(address)}>
                {t('Save')}
              </button>
            ) : (
              state.public && (
                <button className="ghost" disabled={busy} onClick={() => savePublic('')}>
                  {t('Remove')}
                </button>
              )
            )}
          </div>
          {state.public && answers === true && <p className="setting-status">{t('A Dispatch server answers there.')}</p>}
          {state.public && answers === false && <p className="setting-warning">{t('No Dispatch server answered there. People can’t book until it does.')}</p>}
          {state.public && <Hint>{t('Taking it away closes every booking link at once.')}</Hint>}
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

import { Server } from 'lucide-react'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { call } from '../api'
import { t, tn } from '../i18n'
import { computer } from '../platform'
import { Group, Hint } from '../components/Controls'
import type { SectionEntry } from './sections'
import { hostOf } from '../../../server/net/hosts.ts'
import type { ServerState } from '../../../server/api/link.js'
import { phrase } from '../../../server/text/i18n.ts'

export const serverSection: SectionEntry = {
  id: 'server',
  label: phrase('Dispatch server'),
  icon: Server,
  find: [
    { label: phrase('Dispatch server'), also: 'docker self-hosted own server sleep snooze send later link token' },
    { label: phrase('Booking links'), also: 'booking public address domain reverse proxy https' },
  ],
}

/**
 * Settings → Dispatch server: link this Mac to the user's own Dispatch server by address and token, then show whether
 * it answers, what it holds and what is waiting to be handed over; also unlinking. See server/link.ts.
 */
export function ServerSettings() {
  const [state, setState] = useState<ServerState | null>(null)
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stuck, setStuck] = useState(false) // unlinking could not reach the server to take back its jobs
  // The public address as typed, and whether a Dispatch server answered at the saved one.
  const [address, setAddress] = useState<string | null>(null)
  const [answers, setAnswers] = useState<boolean | null>(null)
  const [changing, setChanging] = useState(false) // show the public address field although one is set

  // The state changes while jobs are handed over and the server answers, so poll while the section is shown.
  useEffect(() => {
    const ask = () => call('GET /api/server').then(setState).catch(() => {})
    ask()
    const timer = setInterval(ask, 5_000)
    return () => clearInterval(timer)
  }, [])

  async function link() {
    if (!url.trim() || !token.trim()) return
    setBusy(true)
    setError(null)
    try {
      setState(await call('POST /api/server', { url, token }))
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
      setState(await call('DELETE /api/server', { anyway }))
      setStuck(false)
    } catch (e) {
      setError((e as Error).message)
      setStuck(true)
    } finally {
      setBusy(false)
    }
  }

  /** Saves the public address of the server (used by booking links); '' removes it. */
  async function savePublic(value: string) {
    setBusy(true)
    setError(null)
    try {
      const saved = await call('PUT /api/server/public', { address: value })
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
        <Group>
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
        </Group>
      )}

      {state?.linked && (
        <Group
          hint={computer(
            stuck
              ? t('Unlinking anyway leaves what the server runs, and your accounts, on it until you link again.')
              : t('Unlinking brings what the server runs back to this Mac, and takes your accounts off it.'),
          )}
        >
          <div>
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
          </div>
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
        </Group>
      )}

      {state?.linked && (
        <Group title={t('Booking links')}>
          {state.public && !changing ? (
            <>
              <div className="server-public">
                <p className="setting-status">{t('People book at {address}.', { address: hostOf(state.public) })}</p>
                <button className="ghost" disabled={busy} onClick={() => setChanging(true)}>
                  {t('Change')}
                </button>
                <button className="ghost" disabled={busy} onClick={() => savePublic('')}>
                  {t('Turn off')}
                </button>
              </div>
              {answers === false && <p className="setting-warning">{t('No Dispatch server answered there. People can’t book until it does.')}</p>}
            </>
          ) : (
            <>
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
              <Hint>
                {state.public
                  ? computer(t('Only if people outside reach the server at another address than this Mac does.'))
                  : t('Booking links need the https:// address people outside reach this server at.')}
              </Hint>
            </>
          )}
        </Group>
      )}

      {error && <p className="setting-warning">{error}</p>}
    </div>
  )
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)

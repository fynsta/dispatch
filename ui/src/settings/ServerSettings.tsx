import { Server } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { call, signOut } from '../api'
import { shortDate } from '../times'
import { useCalled } from '../useCalled'
import { t, tn } from '../i18n'
import { computer } from '../platform'
import { useWork } from '../useWork'
import { useSettingsUndo } from './undoing'
import { Group, Hint } from '../components/Controls'
import { TextBox } from '../components/TextBox'
import type { SectionEntry } from './sections'
import { hostOf } from '../../../server/net/hosts.ts'
import type { ServerState } from '../../../server/api/link.ts'
import type { SignedInBrowser } from '../../../server/api/session.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'

export const serverSection: SectionEntry = {
  id: 'server',
  label: phrase('Dispatch server'),
  icon: Server,
  find: [
    { label: phrase('Dispatch server'), also: 'docker self-hosted own server sleep snooze send later link token' },
    { label: phrase('Booking links'), also: 'booking public address domain reverse proxy https' },
  ],
}

export const WHERE_THE_TOKEN_IS = phrase('On the server, cat /var/lib/dispatch/token shows the token; in Docker, docker compose exec dispatch cat /data/token.')

const browserName = ({ browser, system }: SignedInBrowser) => [browser, system].filter(Boolean).join(' · ') || t('Unknown browser')

export function SignedInBrowsers() {
  const [browsers, setBrowsers] = useState<SignedInBrowser[]>([])
  const { busy, error, run } = useWork()

  useCalled('GET /api/browsers', [], [], (answer) => setBrowsers(answer.browsers))

  const signOutOf = (browser: SignedInBrowser) =>
    run(async () => {
      if (browser.here) return signOut()
      await call('DELETE /api/browsers/:id', { id: browser.id })
      setBrowsers((all) => all.filter((b) => b.id !== browser.id))
    })

  return (
    <div className="server-settings">
      <h2>{t('Dispatch server')}</h2>
      <Group title={t('Signed-in browsers')}>
        {browsers.map((browser) => (
          <div key={browser.id} className="source-row">
            <div className="source-about">
              <span>{browserName(browser)}</span>
              <span className="muted small">{browser.here ? t('This browser') : t('Last used {when}', { when: shortDate(browser.used, { inSentence: true }) })}</span>
            </div>
            <button className="ghost" aria-label={t('Sign out {browser}', { browser: browserName(browser) })} disabled={busy} onClick={() => signOutOf(browser)}>
              {t('Sign out')}
            </button>
          </div>
        ))}
      </Group>
      {error && <p className="setting-warning">{error}</p>}
    </div>
  )
}

export function ServerSettings() {
  const [state, setState] = useState<ServerState | null>(null)
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const { undoable, cannotUndo } = useSettingsUndo()
  const { busy, error, run } = useWork()
  const [stuck, setStuck] = useState(false)
  const [address, setAddress] = useState<string | null>(null)
  const [answers, setAnswers] = useState<boolean | null>(null)
  const [changing, setChanging] = useState(false)

  useCalled('GET /api/server', [], [], setState, { every: 5 * SECOND_MS })

  function link() {
    if (!url.trim() || !token.trim()) return
    run(async () => {
      setState(await cannotUndo(call('POST /api/server', { url, token })))
      setUrl('')
      setToken('')
    })
  }

  const unlink = (anyway = false) => run(async () => setState(await cannotUndo(call('DELETE /api/server', { anyway })))).then((done) => setStuck(!done))

  async function putPublic(value: string) {
    const saved = await call('PUT /api/server/public', { address: value })
    setState((s) => (s?.linked ? { ...s, public: saved.public } : s))
    setAnswers(saved.answers)
  }

  const savePublic = (value: string) =>
    run(async () => {
      const was = (state?.linked && state.public) || ''
      await undoable(putPublic(value), () => putPublic(was))
      setAddress(null)
      setChanging(false)
    })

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
            <TextBox value={url} placeholder="https://dispatch.example.com" spellCheck={false} autoComplete="off" onChange={(e) => setUrl(e.target.value)} onKeyDown={onField} />
          </label>
          <label className="stacked">
            <span>{t('Token')}</span>
            <TextBox type="password" value={token} autoComplete="off" spellCheck={false} onChange={(e) => setToken(e.target.value)} onKeyDown={onField} />
          </label>
          <Hint>{t(WHERE_THE_TOKEN_IS)}</Hint>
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
                {t('It can’t be reached: {error} Snooze and send later wait until it can.', { error: sentence(state.error ?? '') })}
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
                <TextBox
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

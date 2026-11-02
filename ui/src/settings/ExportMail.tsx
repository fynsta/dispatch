import { useEffect, useRef, useState } from 'react'
import { accountName, apiLines, type Account } from '../api'
import { Back, Choice } from '../components/Controls'
import { phrase, t, tn } from '../i18n'

type Line = import('../../../server/api/files.js').ExportLine

/** What an export can hold, each ticked on its own. */
const INCLUDED = [
  ['mail', phrase('Mail')],
  ['contacts', phrase('Contacts')],
  ['calendars', phrase('Calendars')],
] as const
type Done = Extract<Line, { done: unknown }>['done']

/** What the export is doing, or has done: the folder and account it is on, the messages written so far, and how it ended. */
type Going = { account?: string; folder?: string; messages: number; done?: Done }

/**
 * Settings → Advanced → Export mail, a page of its own: a copy of what is kept on the servers, which Dispatch can't be the only keeper of,
 * each ticked on its own: the mail, as .eml files in folders or one .mbox file for each folder, for one account or all; the
 * contacts; the calendars. Into a new folder in one the app asks for. It says how far it is, and Cancel, or closing Settings, stops it, and Back waits for it to end with
 * what was written kept, so that no export goes on where nothing shows it.
 */
export function ExportMail({ accounts, onBack }: { accounts: Account[]; onBack: () => void }) {
  const [which, setWhich] = useState('')
  const [format, setFormat] = useState<'eml' | 'mbox'>('eml')
  const [include, setInclude] = useState({ mail: true, contacts: true, calendars: true })
  const [going, setGoing] = useState<Going | null>(null)
  const [error, setError] = useState('')
  const [cancelled, setCancelled] = useState(false)
  const stop = useRef<AbortController | null>(null)
  const [working, setWorking] = useState(false)
  useEffect(() => () => stop.current?.abort(), [])

  async function start() {
    const controller = (stop.current = new AbortController())
    setError('')
    setCancelled(false)
    setWorking(true)
    setGoing({ messages: 0 })
    try {
      await apiLines('POST /api/export', { format, ...include, ...(which && include.mail && { accounts: [which] }) }, controller.signal, (line) => {
        if ('declined' in line) setGoing(null)
        else if ('error' in line) setError(line.error)
        else if ('done' in line) setGoing((g) => ({ ...g, messages: line.done.messages, done: line.done }))
        else if ('folder' in line) setGoing((g) => ({ messages: g?.messages ?? 0, folder: line.folder, account: line.account }))
        else setGoing((g) => ({ ...g, messages: line.messages }))
      })
    } catch (e) {
      if (controller.signal.aborted) setCancelled(true)
      else setError((e as Error).message)
    } finally {
      stop.current = null
      setWorking(false)
    }
  }

  const running = working && going !== null && !going.done
  return (
    <>
      <Back onClick={onBack} disabled={working} />
      <h2>{t('Export mail')}</h2>
      <div className="stacked inline">
        <span>{t('Include')}</span>
        <span className="export-mail-include">
          {INCLUDED.map(([key, label]) => (
            <label key={key} className="check">
              <input type="checkbox" checked={include[key]} disabled={working} onChange={(e) => setInclude((i) => ({ ...i, [key]: e.target.checked }))} />
              <span>{t(label)}</span>
            </label>
          ))}
        </span>
      </div>
      {include.mail && accounts.length > 1 && (
        <Choice label={t('Accounts')} value={which} options={[['', t('All accounts')], ...accounts.map((a) => [a.id, accountName(a)] as [string, string])]} onChange={setWhich} />
      )}
      {include.mail && (
        <Choice
          label={t('Mail as')}
          value={format}
          options={[
            ['eml', t('.eml files in folders')],
            ['mbox', t('One .mbox file per folder')],
          ]}
          onChange={setFormat}
        />
      )}
      <div className="stacked inline export-mail-go">
        <span className="muted small export-mail-status" role="status">
          {running ? (
            <>
              <span className="spinner inline" />
              {going.folder ? t('Exporting {account} · {folder}…', { account: going.account ?? '', folder: going.folder }) : t('Exporting…')} {tn(going.messages, '{n} message so far', '{n} messages so far')}
            </>
          ) : cancelled ? (
            t('Cancelled. What was written so far is kept.')
          ) : going?.done ? (
            finished(going.done)
          ) : null}
        </span>
        {working ? (
          <button className="ghost" onClick={() => stop.current?.abort()}>
            {t('Cancel')}
          </button>
        ) : (
          <button className="ghost" disabled={!Object.values(include).some(Boolean)} onClick={start}>
            {t('Export…')}
          </button>
        )}
      </div>
      {error && <div className="error">{error}</div>}
      {going?.done && going.done.failed.length > 0 && (
        <div className="hint muted small">
          {t('These could not be read:')}
          <ul className="export-mail-failed">
            {going.done.failed.map((f) => (
              <li key={`${f.account}/${f.folder}`}>
                {[f.account, f.folder].filter(Boolean).join(' · ')}: {f.error}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

/** What an export wrote, leaving out what it held none of: "Exported to “…”: 4 messages in 6 folders, 2 contacts." */
function finished(done: Done) {
  const parts = [
    done.messages ? `${tn(done.messages, '{n} message', '{n} messages')} ${tn(done.folders, 'in {n} folder', 'in {n} folders')}` : '',
    done.contacts ? tn(done.contacts, '{n} contact', '{n} contacts') : '',
    done.calendars ? tn(done.calendars, '{n} calendar', '{n} calendars') : '',
  ].filter(Boolean)
  return parts.length ? t('Exported to “{folder}”: {what}.', { folder: done.folder, what: parts.join(', ') }) : t('Nothing to export.')
}

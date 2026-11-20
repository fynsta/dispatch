import { useEffect, useRef, useState } from 'react'
import { apiLines } from '../api'
import { accountName } from '../../../server/accounts/names.ts'
import { Back, Choice, Group } from '../components/Controls'
import { t, tn } from '../i18n'
import type { ExportLine as Line } from '../../../server/api/files.js'
import type { Account } from '../../../server/api/accounts.js'
import { phrase } from '../../../server/text/i18n.ts'

/** The parts an export can include, each ticked separately. */
const INCLUDED = [
  ['mail', phrase('Mail')],
  ['contacts', phrase('Contacts')],
  ['calendars', phrase('Calendars')],
] as const
type Done = Extract<Line, { done: unknown }>['done']

/** Export progress: current account and folder, messages written so far, and the final result once done. */
type Going = { account?: string; folder?: string; messages: number; done?: Done }

/**
 * Settings → Advanced → Export mail: writes a local copy of mail (as .eml files in folders or one .mbox file per
 * folder, for one account or all), contacts and calendars into a new folder inside one the user picks. Shows
 * progress; Cancel or closing Settings stops it, keeping what was written. Back is disabled while it runs, so an
 * export never continues unseen.
 */
export function ExportMail({ accounts, onBack }: { accounts: Account[]; onBack: () => void }) {
  const [accountId, setAccountId] = useState('')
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
      await apiLines('POST /api/export', { format, ...include, ...(accountId && include.mail && { accounts: [accountId] }) }, controller.signal, (line) => {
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
      <Group>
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
        {include.mail && (
          <>
            {accounts.length > 1 && (
              <Choice label={t('Accounts')} value={accountId} options={[['', t('All accounts')], ...accounts.map((a) => [a.id, accountName(a)] as [string, string])]} onChange={setAccountId} />
            )}
            <Choice
              label={t('Mail as')}
              value={format}
              options={[
                ['eml', t('.eml files in folders')],
                ['mbox', t('One .mbox file per folder')],
              ]}
              onChange={setFormat}
            />
          </>
        )}
      </Group>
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

/** Summarises a finished export, omitting empty parts: "Exported to “…”: 4 messages in 6 folders, 2 contacts." */
function finished(done: Done) {
  const parts = [
    done.messages ? `${tn(done.messages, '{n} message', '{n} messages')} ${tn(done.folders, 'in {n} folder', 'in {n} folders')}` : '',
    done.contacts ? tn(done.contacts, '{n} contact', '{n} contacts') : '',
    done.calendars ? tn(done.calendars, '{n} calendar', '{n} calendars') : '',
  ].filter(Boolean)
  return parts.length ? t('Exported to “{folder}”: {what}.', { folder: done.folder, what: parts.join(', ') }) : t('Nothing to export.')
}

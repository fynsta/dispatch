import { useEffect, useRef, useState } from 'react'
import { accountName, apiLines, type Account } from '../api'
import { Choice, Hint, Switch } from '../components/Controls'
import { t, tn } from '../i18n'

type Line = import('../../../server/api/files.js').ExportLine
type Done = Extract<Line, { done: unknown }>['done']

/** What the export is doing, or has done: the folder and account it is on, the messages written so far, and how it ended. */
type Going = { account?: string; folder?: string; messages: number; done?: Done }

/**
 * Settings → Advanced → Export mail: a copy of everything kept on the servers, which Dispatch can't be the only keeper
 * of, as .eml files in folders or one .mbox file for each folder, for one account or all, with the contacts and calendars if
 * asked, into a new folder in one the app asks for. It says how far it is, and Cancel, or closing Settings, stops it with
 * what was written kept, so that no export goes on where nothing shows it.
 */
export function ExportMail({ accounts }: { accounts: Account[] }) {
  const [which, setWhich] = useState('')
  const [format, setFormat] = useState<'eml' | 'mbox'>('eml')
  const [extras, setExtras] = useState(true)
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
      await apiLines('POST /api/export', { format, extras, ...(which && { accounts: [which] }) }, controller.signal, (line) => {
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
      <h3>{t('Export mail')}</h3>
      {accounts.length > 1 && (
        <Choice label={t('Export')} value={which} options={[['', t('All accounts')], ...accounts.map((a) => [a.id, accountName(a)] as [string, string])]} onChange={setWhich} />
      )}
      <Choice
        label={t('As')}
        value={format}
        options={[
          ['eml', t('.eml files in folders')],
          ['mbox', t('One .mbox file per folder')],
        ]}
        onChange={setFormat}
      />
      <Switch label={t('Contacts and calendars too')} checked={extras} onChange={setExtras} />
      <div className="stacked inline">
        <span />
        {working ? (
          <button className="ghost" onClick={() => stop.current?.abort()}>
            {t('Cancel')}
          </button>
        ) : (
          <button className="ghost" onClick={start}>
            {t('Export…')}
          </button>
        )}
      </div>
      {running && (
        <p className="muted small export-mail-progress" role="status">
          <span className="spinner inline" />{' '}
          {going.folder ? t('Exporting {account} · {folder}…', { account: going.account ?? '', folder: going.folder }) : t('Exporting…')} {tn(going.messages, '{n} message so far', '{n} messages so far')}
        </p>
      )}
      {cancelled && <Hint>{t('Cancelled. What was written so far is kept.')}</Hint>}
      {error && <div className="error">{error}</div>}
      {going?.done && <Finished done={going.done} />}
    </>
  )
}

function Finished({ done }: { done: Done }) {
  const parts = [tn(done.messages, '{n} message', '{n} messages'), tn(done.folders, 'in {n} folder', 'in {n} folders')]
  if (done.contacts) parts.push(tn(done.contacts, '{n} contact', '{n} contacts'))
  if (done.calendars) parts.push(tn(done.calendars, '{n} calendar', '{n} calendars'))
  return (
    <div className="imported" role="status">
      {t('Exported to “{folder}”: {what}.', { folder: done.folder, what: parts.join(', ') })}
      {done.failed.length > 0 && (
        <>
          {' ' + t('These could not be read:')}
          <ul className="export-mail-failed">
            {done.failed.map((f) => (
              <li key={`${f.account}/${f.folder}`}>
                {[f.account, f.folder].filter(Boolean).join(' · ')}: {f.error}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

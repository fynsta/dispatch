import { useEffect, useState } from 'react'
import { call, events } from '../api'
import { applyAppearance } from '../appearance'
import { setLanguage, t, useLanguage } from '../i18n'
import { setWeekStart } from '../calendar/calendar'
import { Composer } from './Composer'
import { focusBack } from '../focusBack'
import { Tooltip } from '../components/Tooltip'
import { ToastLine, ToastProvider } from '../app/toast'
import type { Account, Identity } from '../../../server/api/accounts.js'
import type { Draft, TemplateInfo } from '../../../server/api/compose.js'
import type { Settings } from '../../../server/api/settings.js'

/**
 * A draft in its own window (Mac app): just the composer. Sending hands the draft to the main window, which sends it
 * with the usual undo delay. Closing leaves the draft in Drafts. The app asks it to close through the server's events.
 */
export function ComposeWindow({ id }: { id: string }) {
  const [opened, setOpened] = useState<{ draft: Draft; error?: string } | null>(null)
  const [failed, setFailed] = useState('')
  const [accounts, setAccounts] = useState<Account[]>([])
  const [identities, setIdentities] = useState<Record<string, Identity[]>>({})
  const [settings, setSettings] = useState<Settings>({})
  const [templates, setTemplates] = useState<TemplateInfo[]>([])
  const [closeRequest, setCloseRequest] = useState(0)

  useEffect(() => {
    Promise.all([call('GET /api/windows/:id', { id }), call('GET /api/accounts'), call('GET /api/settings')])
      .then(([opened, accounts, settings]) => {
        setAccounts(accounts)
        setSettings(settings)
        // The draft is kept under its own ID, or the window's if it has none.
        setOpened({ ...opened, draft: { ...opened.draft, kept: opened.draft.kept ?? id } })
      })
      .catch((e) => setFailed((e as Error).message))
    call('GET /api/identities')
      .then(setIdentities)
      .catch(() => {})
    call('GET /api/templates')
      .then(setTemplates)
      .catch(() => {})
    const source = events(id)
    source.onmessage = (e) => JSON.parse(e.data).type === 'close' && setCloseRequest((n) => n + 1)
    return () => source.close()
  }, [id])

  useEffect(() => focusBack(), [])
  useEffect(() => applyAppearance(settings.appearance), [settings.appearance])
  useLanguage()
  useEffect(() => setLanguage(settings.language), [settings.language])
  useEffect(() => setWeekStart(settings.weekStart), [settings.weekStart])

  const done = (body: { draft?: Draft; at?: string }) => call('POST /api/windows/:id/close', { id }, body).catch((e) => setFailed((e as Error).message))

  async function saveTemplate(name: string, draft: Draft) {
    const saved = await call('POST /api/templates', { name, draft })
    setTemplates((list) => [...list.filter((other) => other.id !== saved.id), saved])
  }

  if (failed || !opened)
    return (
      <div className="window-scrim">
        <p className="muted window-note">{failed || t('Opening the draft…')}</p>
      </div>
    )
  return (
    <ToastProvider>
      <Composer
        windowed
        closeRequest={closeRequest}
        draft={opened.draft}
        error={opened.error}
        accounts={accounts}
        identities={identities}
        signatures={settings.signatures ?? {}}
        snippets={settings.snippets ?? []}
        ai={settings.ai?.ready === true}
        voice={settings.voice}
        onVoice={(voice) => setSettings((s) => ({ ...s, voice }))}
        spellcheck={settings.spellcheck !== false}
        nudges={settings.nudges !== false}
        templates={templates}
        onSaveTemplate={saveTemplate}
        // The window closes as it hands the draft over; the server discards the Drafts copy, including a save still
        // in flight, by the ID the draft is kept under.
        onSend={(draft) => done({ draft })}
        onSendLater={(draft, at) => done({ draft, at: at.toISOString() })}
        // `stored` is set when the composer has a pending save; wait for it, as closing would cut it short.
        onClose={(stored) => (stored ? stored.then(() => done({})) : done({}))}
      />
      <Tooltip />
      <ToastLine />
    </ToastProvider>
  )
}

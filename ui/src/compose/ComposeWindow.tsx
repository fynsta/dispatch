import { useEffect, useState } from 'react'
import { call, events } from '../api'
import { useWindowLooks } from '../appearance'
import { t } from '../i18n'
import { setWeekStart } from '../weekStart'
import { setMorning } from '../morning'
import { Composer } from './Composer'
import { focusBack } from '../focusBack'
import { Tooltip } from '../components/Tooltip'
import { ToastLine, ToastProvider } from '../toast'
import type { Account, Identity } from '../../../server/api/accounts.ts'
import type { Draft, TemplateInfo } from '../../../server/api/compose.ts'
import { DEFAULT_SHOWN_SETTINGS } from '../../../server/api/settings.ts'

export function ComposeWindow({ id }: { id: string }) {
  const [opened, setOpened] = useState<{ draft: Draft; error?: string } | null>(null)
  const [failed, setFailed] = useState('')
  const [accounts, setAccounts] = useState<Account[]>([])
  const [identities, setIdentities] = useState<Record<string, Identity[]>>({})
  const [settings, setSettings] = useState(DEFAULT_SHOWN_SETTINGS)
  const [templates, setTemplates] = useState<TemplateInfo[]>([])
  const [closeRequest, setCloseRequest] = useState(0)

  useEffect(() => {
    Promise.all([call('GET /api/windows/:id', { id }), call('GET /api/accounts'), call('GET /api/settings')])
      .then(([opened, accounts, settings]) => {
        setAccounts(accounts)
        setSettings(settings)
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

  useEffect(focusBack, [])
  useWindowLooks(settings)
  useEffect(() => void setWeekStart(settings.weekStart), [settings.weekStart])
  useEffect(() => void setMorning(settings.morning), [settings.morning])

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
        signatures={settings.signatures}
        snippets={settings.snippets}
        ai={settings.ai.ready}
        voice={settings.voice}
        onVoice={(voice) => setSettings((s) => ({ ...s, voice }))}
        spellcheck={settings.spellcheck}
        nudges={settings.nudges}
        templates={templates}
        onSaveTemplate={saveTemplate}
        onSend={(draft) => done({ draft })}
        onSendLater={(draft, at) => done({ draft, at: at.toISOString() })}
        onClose={(stored) => (stored ? stored.then(() => done({})) : done({}))}
      />
      <Tooltip />
      <ToastLine />
    </ToastProvider>
  )
}

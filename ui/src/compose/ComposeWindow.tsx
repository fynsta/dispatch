import { useEffect, useState } from 'react'
import { api, events, type Account, type Draft, type Identity, type Settings, type TemplateInfo } from '../api'
import { applyAppearance } from '../mail/appearance'
import { setLanguage, t, useLanguage } from '../i18n'
import { Composer } from './Composer'
import { focusBack } from '../focusBack'
import { Tooltip } from '../components/Tooltip'

/**
 * A draft in a window of its own, from the Mac app: only the composer, beside the main window and other drafts. What it
 * sends, now or later, it hands to the main window, which sends it as its own composer does, with the time to undo it;
 * closed, the draft stays in Drafts. The Mac app asks it to close, when its window is, through the server's events.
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
    Promise.all([api<{ draft: Draft; error?: string }>(`windows/${encodeURIComponent(id)}`), api<Account[]>('accounts'), api<Settings>('settings')])
      .then(([opened, accounts, settings]) => {
        setAccounts(accounts)
        setSettings(settings)
        // Kept on this Mac as it is written, by the ID it had, or else the window's.
        setOpened({ ...opened, draft: { ...opened.draft, kept: opened.draft.kept ?? id } })
      })
      .catch((e) => setFailed((e as Error).message))
    api<Record<string, Identity[]>>('identities')
      .then(setIdentities)
      .catch(() => {})
    api<TemplateInfo[]>('templates')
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

  const done = (body: { draft?: Draft; at?: string }) => api(`windows/${encodeURIComponent(id)}/close`, body).catch((e) => setFailed((e as Error).message))

  async function saveTemplate(name: string, draft: Draft) {
    const saved = await api<TemplateInfo>('templates', { name, draft })
    setTemplates((list) => [...list.filter((other) => other.id !== saved.id), saved])
  }

  if (failed || !opened)
    return (
      <div className="window-scrim">
        <p className="muted window-note">{failed || t('Opening the draft…')}</p>
      </div>
    )
  return (
    <>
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
        templates={templates}
        onSaveTemplate={saveTemplate}
        // The window closes as it hands the draft to the main window to send; the server lets the copy in Drafts go, the
        // newest, which a save under way here may still make, by the ID the draft is kept by.
        onSend={(draft) => done({ draft })}
        onSendLater={(draft, at) => done({ draft, at: at.toISOString() })}
        // The composer has handed over what was left to do, as it does with a draft kept by an ID, which the server gives
        // every window's; one without waits for its save, which closing would cut short.
        onClose={(stored) => (stored ? stored.then(() => done({})) : done({}))}
      />
      <Tooltip />
    </>
  )
}

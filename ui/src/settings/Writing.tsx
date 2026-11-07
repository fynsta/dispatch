import { Paperclip, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { call } from '../api'
import { t, tx } from '../i18n'
import { shown } from '../keys'
import { system } from '../platform'
import { DictationSettings } from '../voice/Dictation'
import { Hint, Switch } from '../components/Controls'
import type { Account } from '../../../server/api/accounts.js'
import type { Settings, Snippet } from '../../../server/api/settings.js'
import type { TemplateInfo } from '../../../server/api/compose.js'
import type { VoiceState } from '../../../server/api/voice.js'
import { phrase } from '../../../server/text/i18n.ts'


type Writing = Required<Pick<Settings, 'signatures' | 'snippets'>>

/** Normalises snippets: a name is one word (typed after `;`), and empty snippets are dropped. */
const cleaned = ({ signatures, snippets }: Writing): Writing => ({
  signatures,
  snippets: snippets
    .map((s) => ({ name: s.name.trim().replace(/^;+/, '').replace(/\s+/g, '-'), text: s.text }))
    .filter((s) => s.name && s.text.trim()),
})

type Props = {
  accounts: Account[]
  settings: Settings
  templates: TemplateInfo[]
  onSave: (changes: Writing) => void
  /** Applied immediately, not when the section closes. */
  onSpellcheck: (on: boolean) => void
  onNudges: (on: boolean) => void
  /** Receives the updated templates after one is renamed or removed (applied immediately). */
  onTemplates: (templates: TemplateInfo[]) => void
  /** Receives the server's dictation settings after a change (saved immediately). */
  onVoice?: (voice: VoiceState) => void
}

/**
 * Settings → Writing: spellcheck and dictation (saved immediately), signatures and `;` snippets (saved when the section
 * closes), and the templates saved from the composer, which can be renamed or removed.
 */
export function WritingSettings({ accounts, settings, templates, onSave, onSpellcheck, onNudges, onTemplates, onVoice }: Props) {
  const [signatures, setSignatures] = useState(settings.signatures ?? {})
  const [snippets, setSnippets] = useState<Snippet[]>(settings.snippets ?? [])
  const latest = useRef<Writing>({ signatures, snippets })
  latest.current = { signatures, snippets }

  useEffect(() => {
    const before = JSON.stringify(cleaned({ signatures: settings.signatures ?? {}, snippets: settings.snippets ?? [] }))
    return () => {
      const after = cleaned(latest.current)
      if (JSON.stringify(after) !== before) onSave(after)
    }
  }, [])

  const edit = (i: number, change: Partial<Snippet>) => setSnippets((list) => list.map((s, j) => (j === i ? { ...s, ...change } : s)))

  return (
    <div className="writing">
      <h2>{t('Writing')}</h2>

      <Switch label={t('Check spelling as you type')} checked={settings.spellcheck !== false} onChange={onSpellcheck} />
      <Switch label={t('Check recipients before sending')} checked={settings.nudges !== false} onChange={onNudges} />

      {settings.voice && onVoice && <DictationSettings state={settings.voice} ai={settings.ai} onChange={onVoice} />}

      <h3>{t('Signatures')}</h3>
      <p className="muted small">{t('Added below new messages, replies and forwards from the account.')}</p>
      {accounts.map((a) => (
        <label key={a.id} className="stacked">
          <span>{a.email}</span>
          <textarea
            rows={3}
            value={signatures[a.id] ?? ''}
            onChange={(e) => setSignatures((all) => ({ ...all, [a.id]: e.target.value }))}
            placeholder={a.name || t('No signature')}
          />
        </label>
      ))}

      <h3>{t('Snippets')}</h3>
      <p className="muted small">
        {tx('Type {key} and a snippet’s name to insert it. {placeholder} becomes the first recipient’s first name.', {
          key: <kbd key="key">;</kbd>,
          placeholder: <code key="placeholder">{'{first_name}'}</code>,
        })}
      </p>
      <div className="settings-card">
        {snippets.map((s, i) => (
          <div key={i} className="snippet-edit">
            <label className="name">
              <span>;</span>
              <input value={s.name} onChange={(e) => edit(i, { name: e.target.value })} placeholder={t('name')} spellCheck={false} />
            </label>
            <button className="icon" title={t('Remove')} aria-label={t('Remove snippet')} onClick={() => setSnippets((list) => list.filter((_, j) => j !== i))}>
              <Trash2 size={15} />
            </button>
            <textarea rows={3} value={s.text} onChange={(e) => edit(i, { text: e.target.value })} placeholder={`${t('Hi {first_name},')}\n\n${t('Thanks for…')}`} />
          </div>
        ))}
        {!snippets.length && <p className="settings-card-empty">{t('No snippets yet.')}</p>}
        <button className="settings-card-add" onClick={() => setSnippets((list) => [...list, { name: '', text: '' }])}>
          <Plus size={15} /> {t('Add snippet')}
        </button>
      </div>

      <h3>{t('Templates')}</h3>
      <p className="muted small">
        {tx('A whole message to start from, with recipients, subject and files. Save one with Template in the composer; use it with {key} and its name, or in {palette}.', {
          key: <kbd key="key">;</kbd>,
          palette: <kbd key="palette">{shown('⌘K')}</kbd>,
        })}
      </p>
      <div className="settings-card">
        {templates.map((template) => (
          <TemplateRow key={template.id} template={template} onTemplates={onTemplates} />
        ))}
        {!templates.length && <p className="settings-card-empty">{t('No templates yet.')}</p>}
      </div>
    </div>
  )
}

/** A template row: renamed when its name field loses focus, removed immediately. */
function TemplateRow({ template, onTemplates }: { template: TemplateInfo; onTemplates: (templates: TemplateInfo[]) => void }) {
  const [name, setName] = useState(template.name)
  const [error, setError] = useState('')
  useEffect(() => setName(template.name), [template.name])
  const files = template.attachments.filter((a) => !a.cid)
  const change = (request: Promise<TemplateInfo[]>) =>
    request
      .then((list) => (setError(''), onTemplates(list)))
      .catch((e) => setError((e as Error).message))

  function rename() {
    if (name.trim() && name.trim() !== template.name) change(call('PATCH /api/templates/:id', { id: template.id }, { name }))
    else setName(template.name)
  }

  return (
    <div className="snippet-edit template-edit">
      <label className="name">
        <span>;</span>
        <input value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} aria-label={t('Template name')} spellCheck={false} />
      </label>
      <button className="icon" title={t('Remove')} aria-label={t('Remove template')} onClick={() => change(call('DELETE /api/templates/:id', { id: template.id }))}>
        <Trash2 size={15} />
      </button>
      <p className="template-summary muted small">
        {[template.to && t('To {to}', { to: template.to }), template.subject || t('(no subject)')].filter(Boolean).join(' · ')}
        {files.length > 0 && (
          <span className="nowrap">
            {' · '}
            <Paperclip size={12} /> {files.map((f) => f.filename).join(', ')}
          </span>
        )}
      </p>
      {error && <p className="error small">{error}</p>}
    </div>
  )
}

import { Paperclip, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, type Account, type Settings, type Snippet, type TemplateInfo, type VoiceState } from './api'
import { phrase, t, tx } from './i18n'
import { shown } from './keys'
import { system } from './platform'
import { DictationSettings } from './Dictation'
import { Hint, Switch } from './Settings'

/** Whose languages spelling is checked in. */
const SPELLING = {
  mac: phrase('Underlines misspelled words in the subject and the message. Right-click one for suggestions, or to learn it. The languages are macOS’s.'),
  windows: phrase('Underlines misspelled words in the subject and the message. Right-click one for suggestions, or to learn it. The languages are Windows’.'),
  linux: phrase('Underlines misspelled words in the subject and the message. Right-click one for suggestions, or to learn it.'),
}

type Writing = Required<Pick<Settings, 'signatures' | 'snippets'>>

/** A snippet's name is one word, typed after `;`. */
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
  /** Spelling is turned on or off at once, not as the section closes. */
  onSpellcheck: (on: boolean) => void
  /** The templates as they are after one is renamed or removed, which happens at once. */
  onTemplates: (templates: TemplateInfo[]) => void
  /** Dictation's settings as the server has them after a change, which is saved at once. */
  onVoice?: (voice: VoiceState) => void
}

/**
 * Whether the composer checks spelling, and dictation's settings, saved at once. Each account's signature and the snippets to type with `;`, in
 * Settings; saved as the section closes, however it closes. And the templates saved from the composer, to rename or remove.
 */
export function WritingSettings({ accounts, settings, templates, onSave, onSpellcheck, onTemplates, onVoice }: Props) {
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
      <Hint>{t(SPELLING[system])}</Hint>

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
        {tx('Type {key} and a snippet’s name in a message to put it in. {placeholder} becomes the first recipient’s first name.', {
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
        {tx('A whole message to start from, with its recipients, subject and files. Save one with Template in the composer; type {key} and its name in a message, or pick it in {palette}, to use it.', {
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

/** A template, renamed as its name field is left, and removed at once. */
function TemplateRow({ template, onTemplates }: { template: TemplateInfo; onTemplates: (templates: TemplateInfo[]) => void }) {
  const [name, setName] = useState(template.name)
  const [error, setError] = useState('')
  useEffect(() => setName(template.name), [template.name])
  const files = template.attachments.filter((a) => !a.cid)
  const change = (method: 'PATCH' | 'DELETE', body?: unknown) =>
    api<TemplateInfo[]>(`templates/${encodeURIComponent(template.id)}`, body, method)
      .then((list) => (setError(''), onTemplates(list)))
      .catch((e) => setError((e as Error).message))

  function rename() {
    if (name.trim() && name.trim() !== template.name) change('PATCH', { name })
    else setName(template.name)
  }

  return (
    <div className="snippet-edit template-edit">
      <label className="name">
        <span>;</span>
        <input value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} aria-label={t('Template name')} spellCheck={false} />
      </label>
      <button className="icon" title={t('Remove')} aria-label={t('Remove template')} onClick={() => change('DELETE')}>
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

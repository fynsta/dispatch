import { Paperclip, PenLine, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { call } from '../api'
import { t, tn, tx } from '../i18n'
import { DictationSettings } from './Dictation'
import { Choice, Group, Switch } from '../components/Controls'
import type { SectionEntry } from './sections'
import type { Settings, Snippet } from '../../../server/api/settings.js'
import type { TemplateInfo } from '../../../server/api/compose.js'
import type { VoiceState } from '../../../server/api/voice.js'
import { phrase } from '../../../server/text/i18n.ts'
import { snippetName } from '../../../server/mail/snippetnames.ts'
import { filesOf } from '../compose/largest'

export const writingSection: SectionEntry = {
  id: 'writing',
  label: phrase('Writing'),
  icon: PenLine,
  find: [
    { label: phrase('Undo send'), also: 'seconds delay' },
    { label: phrase('Check spelling as you type'), also: 'spellcheck' },
    { label: phrase('Check recipients before sending'), also: 'nudges reply all mailing list typo mistyped outsider external warn' },
    { label: phrase('Snippets') },
    { label: phrase('Templates') },
    { label: phrase('Dictation'), also: 'voice speech microphone whisper' },
  ],
}

/** Normalises snippets' names, and drops empty snippets. */
const cleaned = (snippets: Snippet[]): Snippet[] =>
  snippets.map((s) => ({ name: snippetName(s.name), text: s.text })).filter((s) => s.name && s.text.trim())

type Props = {
  settings: Settings
  templates: TemplateInfo[]
  /** Switches and choices save as they change, snippets when the section closes. */
  onSave: (changes: Partial<Settings>) => void
  /** Receives the updated templates after one is renamed or removed (applied immediately). */
  onTemplates: (templates: TemplateInfo[]) => void
  /** Receives the server's dictation settings after a change (saved immediately). */
  onVoice?: (voice: VoiceState) => void
}

/**
 * Settings → Writing: spellcheck, recipient checks and Undo send, `;` snippets (saved when the section closes), the
 * templates saved from the composer, which can be renamed or removed, and dictation.
 */
export function WritingSettings({ settings, templates, onSave, onTemplates, onVoice }: Props) {
  const [snippets, setSnippets] = useState<Snippet[]>(settings.snippets ?? [])
  const latest = useRef(snippets)
  latest.current = snippets

  useEffect(() => {
    const before = JSON.stringify(cleaned(settings.snippets ?? []))
    return () => {
      const after = cleaned(latest.current)
      if (JSON.stringify(after) !== before) onSave({ snippets: after })
    }
  }, [])

  const edit = (i: number, change: Partial<Snippet>) => setSnippets((list) => list.map((s, j) => (j === i ? { ...s, ...change } : s)))

  return (
    <div className="writing">
      <h2>{t('Writing')}</h2>

      <Group>
        <Switch label={t('Check spelling as you type')} checked={settings.spellcheck !== false} onChange={(spellcheck) => onSave({ spellcheck })} />
        <Switch label={t('Check recipients before sending')} checked={settings.nudges !== false} onChange={(nudges) => onSave({ nudges })} />
        <Choice
          label={t('Undo send')}
          value={settings.undoSend ?? 5}
          options={[5, 10, 20, 30].map((s) => [s, tn(s, '{n} second', '{n} seconds')])}
          onChange={(undoSend) => onSave({ undoSend })}
        />
      </Group>

      <Group
        title={t('Snippets')}
        hint={tx('Type {key} and a snippet’s name to insert it. {placeholder} becomes the first recipient’s first name.', {
          key: <kbd key="key">;</kbd>,
          placeholder: <code key="placeholder">{'{first_name}'}</code>,
        })}
      >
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
      </Group>

      <Group title={t('Templates')}>
        {templates.map((template) => (
          <TemplateRow key={template.id} template={template} onTemplates={onTemplates} />
        ))}
        {!templates.length && (
          <p className="settings-card-empty">{tx('None yet. Save a message as one with Template in the composer, then start from it with {key} and its name.', { key: <kbd key="key">;</kbd> })}</p>
        )}
      </Group>

      {settings.voice && onVoice && <DictationSettings state={settings.voice} ai={settings.ai} onChange={onVoice} />}
    </div>
  )
}

/** A template row: renamed when its name field loses focus, removed immediately. */
function TemplateRow({ template, onTemplates }: { template: TemplateInfo; onTemplates: (templates: TemplateInfo[]) => void }) {
  const [name, setName] = useState(template.name)
  const [error, setError] = useState('')
  useEffect(() => setName(template.name), [template.name])
  const files = filesOf(template.attachments)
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

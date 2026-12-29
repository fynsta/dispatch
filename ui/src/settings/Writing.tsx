import { Paperclip, PenLine, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call } from '../api'
import { useSettingsUndo, type SaveSettings } from './undoing'
import { useSavedWhileTyping } from './useSavedWhileTyping'
import { useWork } from '../useWork'
import { t, tn, tx } from '../i18n'
import { DictationSettings } from './Dictation'
import { Action } from '../components/Action'
import { Confirm } from '../components/Confirm'
import { CardEmpty, Choice, Group, Switch } from '../components/Controls'
import { TextArea } from '../components/TextBox'
import type { SectionEntry } from './sections'
import type { ShownSettings, Snippet } from '../../../server/api/settings.ts'
import type { TemplateInfo } from '../../../server/api/compose.ts'
import type { VoiceState } from '../../../server/api/voice.ts'
import type { Account } from '../../../server/api/accounts.ts'
import { accountName } from '../../../server/accounts/names.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { snippetName } from '../../../server/mail/snippetnames.ts'
import { filesOf } from '../compose/attachments'
import { subjectOf } from '../mail/threads'

export const writingSection: SectionEntry = {
  id: 'writing',
  label: phrase('Writing'),
  icon: PenLine,
  find: [
    { label: phrase('Default sending account'), also: 'sender from new mail compose write' },
    { label: phrase('Undo send'), also: 'seconds delay' },
    { label: phrase('Check spelling as you type'), also: 'spellcheck' },
    { label: phrase('Check recipients before sending'), also: 'nudges reply all mailing list typo mistyped outsider external warn' },
    { label: phrase('Snippets') },
    { label: phrase('Templates') },
    { label: phrase('Dictation'), also: 'voice speech microphone whisper' },
  ],
}

const cleaned = (snippets: Snippet[]): Snippet[] =>
  snippets.map((s) => ({ name: snippetName(s.name), text: s.text })).filter((s) => s.name && s.text.trim())

type Props = {
  settings: ShownSettings
  accounts: Account[]
  defaultSendingAccount: string | undefined
  templates: TemplateInfo[]
  onSave: SaveSettings
  onTemplates: (templates: TemplateInfo[]) => void
  onVoice?: (voice: VoiceState) => void
}

export function WritingSettings({ settings, accounts, defaultSendingAccount, templates, onSave, onTemplates, onVoice }: Props) {
  const [snippets, setSnippets] = useSavedWhileTyping(settings.snippets, cleaned, (after, typedIn) => onSave({ snippets: after }, typedIn))

  const edit = (i: number, change: Partial<Snippet>) => setSnippets((list) => list.map((s, j) => (j === i ? { ...s, ...change } : s)))

  return (
    <div className="writing">
      <h2>{t('Writing')}</h2>

      <Group>
        {accounts.length > 1 && defaultSendingAccount && (
          <Choice
            label={t('Default sending account')}
            value={defaultSendingAccount}
            options={accounts.map((a) => [a.id, accountName(a)])}
            onChange={(defaultSendingAccount) => onSave({ defaultSendingAccount })}
          />
        )}
        <Switch label={t('Check spelling as you type')} checked={settings.spellcheck} onChange={(spellcheck) => onSave({ spellcheck })} />
        <Switch label={t('Check recipients before sending')} checked={settings.nudges} onChange={(nudges) => onSave({ nudges })} />
        <Choice
          label={t('Undo send')}
          value={settings.undoSend}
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
            <label className="text-frame snippet-name">
              <span>;</span>
              <input className="text-frame-input" value={s.name} onChange={(e) => edit(i, { name: e.target.value })} placeholder={t('name')} spellCheck={false} />
            </label>
            <Action icon={<Trash2 size={15} />} label={t('Remove snippet')} tip={t('Remove')} onClick={() => setSnippets((list) => list.filter((_, j) => j !== i))} />
            <TextArea rows={3} value={s.text} onChange={(e) => edit(i, { text: e.target.value })} placeholder={`${t('Hi {first_name},')}\n\n${t('Thanks for…')}`} />
            {s.text.trim() && !snippetName(s.name) && <p className="snippet-note small">{t('Add a name to save this snippet.')}</p>}
          </div>
        ))}
        {!snippets.length && <CardEmpty>{t('No snippets yet.')}</CardEmpty>}
        <button className="settings-card-add" onClick={() => setSnippets((list) => [...list, { name: '', text: '' }])}>
          <Plus size={15} /> {t('Add snippet')}
        </button>
      </Group>

      <Group title={t('Templates')}>
        {templates.map((template) => (
          <TemplateRow key={template.id} template={template} onTemplates={onTemplates} />
        ))}
        {!templates.length && (
          <CardEmpty>{tx('None yet. Save a message as one with Template in the composer, then start from it with {key} and its name.', { key: <kbd key="key">;</kbd> })}</CardEmpty>
        )}
      </Group>

      {settings.voice && onVoice && <DictationSettings state={settings.voice} ai={settings.ai} onChange={onVoice} />}
    </div>
  )
}

function TemplateRow({ template, onTemplates }: { template: TemplateInfo; onTemplates: (templates: TemplateInfo[]) => void }) {
  const [name, setName] = useState(template.name)
  const { error, run } = useWork()
  const [removing, setRemoving] = useState(false)
  useEffect(() => void setName(template.name), [template.name])
  const files = filesOf(template.attachments)
  const { undoable, cannotUndo } = useSettingsUndo()

  const renameTo = (name: string) => call('PATCH /api/templates/:id', { id: template.id }, { name }).then(onTemplates)

  function rename() {
    if (name.trim() && name.trim() !== template.name) run(() => undoable(renameTo(name), () => renameTo(template.name)))
    else setName(template.name)
  }

  return (
    <div className="snippet-edit template-edit">
      <label className="text-frame snippet-name">
        <span>;</span>
        <input className="text-frame-input" value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} aria-label={t('Template name')} spellCheck={false} />
      </label>
      <Action icon={<Trash2 size={15} />} label={t('Remove template')} tip={t('Remove')} onClick={() => setRemoving(true)} />
      {removing && (
        <Confirm
          title={t('Remove {name}?', { name: template.name })}
          detail=""
          confirm={t('Remove {name}', { name: template.name })}
          cancel={t('Keep')}
          danger
          onConfirm={() => run(() => cannotUndo(call('DELETE /api/templates/:id', { id: template.id })).then(onTemplates))}
          onClose={() => setRemoving(false)}
        />
      )}
      <p className="template-summary muted small">
        {[template.to && t('To {to}', { to: template.to }), subjectOf(template.subject)].filter(Boolean).join(' · ')}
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

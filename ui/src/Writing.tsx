import { Paperclip, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, type Account, type Settings, type Snippet, type TemplateInfo } from './api'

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
  /** The templates as they are after one is renamed or removed, which happens at once. */
  onTemplates: (templates: TemplateInfo[]) => void
}

/**
 * Each account's signature and the snippets to type with `;`, in Settings; saved as the section closes, however it
 * closes. And the templates saved from the composer, to rename or remove.
 */
export function WritingSettings({ accounts, settings, templates, onSave, onTemplates }: Props) {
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
      <h2>Signatures, snippets and templates</h2>

      <h3>Signatures</h3>
      <p className="muted small">Added below new messages, replies and forwards from the account.</p>
      {accounts.map((a) => (
        <label key={a.id} className="stacked">
          <span>{a.email}</span>
          <textarea
            rows={3}
            value={signatures[a.id] ?? ''}
            onChange={(e) => setSignatures((all) => ({ ...all, [a.id]: e.target.value }))}
            placeholder={a.name || 'No signature'}
          />
        </label>
      ))}

      <h3>Snippets</h3>
      <p className="muted small">
        Type <kbd>;</kbd> and a snippet's name in a message to put it in. <code>{'{first_name}'}</code> becomes the first recipient's first name.
      </p>
      {snippets.map((s, i) => (
        <div key={i} className="snippet-edit">
          <label className="name">
            <span>;</span>
            <input value={s.name} onChange={(e) => edit(i, { name: e.target.value })} placeholder="name" spellCheck={false} />
          </label>
          <button className="icon" title="Remove" aria-label="Remove snippet" onClick={() => setSnippets((list) => list.filter((_, j) => j !== i))}>
            <Trash2 size={15} />
          </button>
          <textarea rows={3} value={s.text} onChange={(e) => edit(i, { text: e.target.value })} placeholder={'Hi {first_name},\n\nThanks for…'} />
        </div>
      ))}
      <button className="ghost" onClick={() => setSnippets((list) => [...list, { name: '', text: '' }])}>
        <Plus size={15} /> Add snippet
      </button>

      <h3>Templates</h3>
      <p className="muted small">
        A whole message to start from, with its recipients, subject and files. Save one with Template in the composer; type <kbd>;</kbd> and its name
        in a message, or pick it in <kbd>⌘K</kbd>, to use it.
      </p>
      {templates.map((t) => (
        <TemplateRow key={t.id} template={t} onTemplates={onTemplates} />
      ))}
      {!templates.length && <p className="muted small">No templates yet.</p>}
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
        <input value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} aria-label="Template name" spellCheck={false} />
      </label>
      <button className="icon" title="Remove" aria-label="Remove template" onClick={() => change('DELETE')}>
        <Trash2 size={15} />
      </button>
      <p className="template-summary muted small">
        {[template.to && `To ${template.to}`, template.subject || '(no subject)'].filter(Boolean).join(' · ')}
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

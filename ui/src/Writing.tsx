import { Plus, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Account, Settings, Snippet } from './api'

type Writing = Required<Pick<Settings, 'signatures' | 'snippets'>>

/** A snippet's name is one word, typed after `;`. */
const cleaned = ({ signatures, snippets }: Writing): Writing => ({
  signatures,
  snippets: snippets
    .map((s) => ({ name: s.name.trim().replace(/^;+/, '').replace(/\s+/g, '-'), text: s.text }))
    .filter((s) => s.name && s.text.trim()),
})

/** Each account's signature and the snippets to type with `;`; saved as the sheet closes, however it closes. */
export function WritingSettings({ accounts, settings, onSave, onClose }: { accounts: Account[]; settings: Settings; onSave: (changes: Writing) => void; onClose: () => void }) {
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
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet writing" onMouseDown={(e) => e.stopPropagation()}>
        <button className="icon close" onClick={onClose} title="Close  Esc">
          <X size={16} />
        </button>
        <h2>Signatures and snippets</h2>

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

        <button className="primary wide" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}

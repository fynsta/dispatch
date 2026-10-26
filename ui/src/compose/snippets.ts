import { fold } from '../../../server/fold.js'
import { api, type Draft, type Saved, type Snippet, type Template, type TemplateInfo } from '../api'
import { useDictation } from '../voice/Dictation'
import { signatureOf, swapSignature, withFirstName } from './drafts'
import type { RichText } from './Editor'
import { t } from '../i18n'
import type { Edit } from './rich'
import type * as React from 'react'
import type { Offer, Typing } from './Composer'

/** Snippets and templates: `;` and the start of a name, at the start of a word, offers those with that name. */
export function composerSnippets(scope: ComposerSnippetsScope) {
  const {
    typing, snippets, templates, setTyping, setChoice, draft, setDraft, d, caret, setError, latest, setCopies,
    onSaveTemplate, setNaming, body, saved, signatures, setStatus
  } = scope
  const offersFor = (typed: Typing | null): Offer[] => {
    const startsWith = (name: string) => typed && fold(name).startsWith(fold(typed.name))
    return typed
      ? [...snippets.filter((s) => startsWith(s.name)).map((snippet) => ({ snippet })), ...templates.filter((template) => startsWith(template.name)).map((template) => ({ template }))].slice(0, 6)
      : []
  }
  const offered = offersFor(typing)

  /** The `;` and start of a name typed before the caret in `area`, if any. */
  function typedIn(area: RichText): Typing | null {
    const at = area.selectionStart
    const typed = at === area.selectionEnd && (snippets.length || templates.length) ? area.value.slice(0, at).match(/(?:^|\s);([\p{L}\p{N}_-]*)$/u) : null
    return typed ? { start: at - typed[1].length - 1, end: at, name: typed[1] } : null
  }

  function notice(area: RichText) {
    const typed = typedIn(area)
    setTyping(typed)
    if (typed?.name !== typing?.name) setChoice(0)
  }

  function insert(offer: Offer, at = typing) {
    if (!at) return
    if ('template' in offer) return applyTemplate(offer.template.id, at)
    // {first_name} waits for a recipient, if there is none yet, as a template's does.
    const text = draft.to ? withFirstName(offer.snippet.text, draft.to) : offer.snippet.text
    setDraft((d) => ({ ...d, text: d.text.slice(0, at.start) + text + d.text.slice(at.end) }))
    caret.current = [at.start + text.length, at.start + text.length]
    setTyping(null)
  }

  /**
   * A template in place of the `;` typed: its text there, its files added, and its recipients and subject where the
   * draft has none yet. {first_name} waits for a recipient, if there is none yet.
   */
  async function applyTemplate(id: string, at: Typing) {
    setTyping(null)
    let template: Template
    try {
      template = await api<Template>(`templates/${encodeURIComponent(id)}`)
    } catch (e) {
      return setError((e as Error).message)
    }
    const to = latest.current.to || template.to
    const text = to ? withFirstName(template.text, to) : template.text
    if (template.cc || template.bcc) setCopies(true)
    setDraft((d) => ({
      ...d,
      to: d.to || template.to,
      cc: d.cc || template.cc,
      bcc: d.bcc || template.bcc,
      subject: d.subject || template.subject,
      text: d.text.slice(0, at.start) + text + d.text.slice(at.end),
      attachments: [...d.attachments, ...template.attachments],
    }))
    caret.current = [at.start + text.length, at.start + text.length]
  }

  /** Saves what is written as a template, without the signature, which a message from it gets as any other does. */
  async function saveTemplate(name: string) {
    if (!onSaveTemplate || !name.trim()) return
    setNaming(null)
    body.current?.focus()
    const { quote, inReplyTo, references, forwarding, forward, saved, remind, ...rest } = draft
    try {
      await onSaveTemplate(name, { ...rest, text: swapSignature(draft.text, signatureOf(signatures, draft.accountId, draft.from), undefined).trimEnd() })
      setStatus(t('Saved as the template ;{name}', { name: name.trim().replace(/^;+/, '').replace(/\s+/g, '-') }))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  /** Makes an edit as typing would, so ⌘Z takes it back. */
  function apply(edit: Edit) {
    const area = body.current
    if (!area) return
    area.focus()
    area.apply(edit)
  }
  return { offered, offersFor, typedIn, notice, insert, saveTemplate, apply }
}

export type ComposerSnippetsScope = {
  typing: Typing | null
  snippets: Snippet[]
  templates: TemplateInfo[]
  setTyping: React.Dispatch<React.SetStateAction<Typing | null>>
  setChoice: React.Dispatch<React.SetStateAction<number>>
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  d: ReturnType<typeof useDictation>
  caret: React.RefObject<[number, number] | null>
  setError: React.Dispatch<React.SetStateAction<string>>
  latest: React.RefObject<Draft>
  setCopies: React.Dispatch<React.SetStateAction<boolean>>
  onSaveTemplate: ((name: string, draft: Draft) => Promise<void>) | undefined
  setNaming: React.Dispatch<React.SetStateAction<string | null>>
  body: React.RefObject<RichText | null>
  saved: React.RefObject<Saved | undefined>
  signatures: Record<string, string>
  setStatus: React.Dispatch<React.SetStateAction<string>>
}

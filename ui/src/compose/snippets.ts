import { useState } from 'react'
import { fold } from '../../../server/text/fold.ts'
import { snippetName } from '../../../server/mail/snippetnames.ts'
import { call } from '../api'
import { withFirstName } from './drafts'
import { signatureOf, swapSignature } from './signatures'
import type { RichText } from './Editor'
import { t } from '../i18n'
import { stepOf, stepped } from '../listKeys'
import type * as React from 'react'
import type { Draft, Template, TemplateInfo } from '../../../server/api/compose.js'
import type { Snippet } from '../../../server/api/settings.js'

export type Typing = { start: number; end: number; name: string }
export type Offer = { snippet: Snippet } | { template: TemplateInfo }

export function useSnippets(scope: SnippetsScope) {
  const { snippets, templates, draft, setDraft, caret, setError, latest, showCopies, onSaveTemplate, body, signatures, setStatus } = scope
  const [typing, setTyping] = useState<Typing | null>(null)
  const [choice, setChoice] = useState(0)
  const [naming, setNaming] = useState<string | null>(null)
  const offersFor = (typed: Typing | null): Offer[] => {
    const startsWith = (name: string) => typed && fold(name).startsWith(fold(typed.name))
    return typed
      ? [...snippets.filter((s) => startsWith(s.name)).map((snippet) => ({ snippet })), ...templates.filter((template) => startsWith(template.name)).map((template) => ({ template }))].slice(0, 6)
      : []
  }
  const offered = offersFor(typing)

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
    const text = draft.to ? withFirstName(offer.snippet.text, draft.to) : offer.snippet.text
    setDraft((d) => ({ ...d, text: d.text.slice(0, at.start) + text + d.text.slice(at.end) }))
    caret.current = [at.start + text.length, at.start + text.length]
    setTyping(null)
  }

  async function applyTemplate(id: string, at: Typing) {
    setTyping(null)
    let template: Template
    try {
      template = await call('GET /api/templates/:id', { id })
    } catch (e) {
      return setError((e as Error).message)
    }
    const to = latest.current.to || template.to
    const text = to ? withFirstName(template.text, to) : template.text
    if (template.cc || template.bcc) showCopies()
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

  async function saveTemplate(name: string) {
    if (!onSaveTemplate || !name.trim()) return
    setNaming(null)
    body.current?.focus()
    const { quote, inReplyTo, references, forwarding, forward, saved, remind, ...rest } = draft
    try {
      await onSaveTemplate(name, { ...rest, text: swapSignature(draft.text, signatureOf(signatures, draft.accountId, draft.from), undefined).trimEnd() })
      setStatus(t('Saved as the template ;{name}', { name: snippetName(name) }))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  function onOfferKey(e: globalThis.KeyboardEvent, area: RichText) {
    const now = typedIn(area)
    const offers = offersFor(now)
    if (!offers.length || e.metaKey || e.ctrlKey) return
    if (stepOf(e)) setChoice((i) => stepped(i, stepOf(e), offers.length, { wrap: true }))
    else if (e.key === 'Enter' || e.key === 'Tab') insert(offers[now?.name === typing?.name ? choice : 0] ?? offers[0], now)
    else if (e.key === 'Escape') setTyping(null)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return { typing, setTyping, choice, setChoice, naming, setNaming, offered, notice, insert, saveTemplate, onOfferKey }
}

type SnippetsScope = {
  snippets: Snippet[]
  templates: TemplateInfo[]
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  caret: React.RefObject<[number, number] | null>
  setError: (error: string) => void
  latest: React.RefObject<Draft>
  showCopies: () => void
  onSaveTemplate: ((name: string, draft: Draft) => Promise<void>) | undefined
  body: React.RefObject<RichText | null>
  signatures: Record<string, string>
  setStatus: (status: string) => void
}

import type * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { apiStream, type Draft, type WriteRequest } from '../api'
import { type WriteMode } from '../ai/WriteBar'
import { signatureBlock, signatureOf } from './drafts'
import { type RichText } from './Editor'
import { t } from '../i18n'

/** What Write with AI is asked to do, and the part of the text, from `start` to `end`, that what it writes takes the place of. */
export type Writing = { mode: WriteMode; start: number; end: number; tidy?: boolean }

type Scope = {
  ai: boolean
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  signatures: Record<string, string>
  body: React.RefObject<RichText | null>
  /** Where the caret goes once the text has changed. */
  caret: React.RefObject<[number, number] | null>
  /** The names a tidying spells right. */
  names: () => string[]
}

/** Write with AI, ⌘J: the line that takes what to write, and the text AI writes into the draft as it comes. */
export function useWriteWithAi({ ai, draft, setDraft, signatures, body, caret, names }: Scope) {
  const [writing, setWriting] = useState<Writing | null>(null)
  const [running, setRunning] = useState(false)
  const [writeError, setWriteError] = useState<string | null>(null)
  const stopper = useRef<AbortController | null>(null)
  // What the text was before AI last wrote in it, which ⌘Z puts back while the text is still as AI left it.
  const unwrite = useRef<{ before: string; after: string } | null>(null)

  // Closing the composer stops what AI is writing.
  useEffect(() => () => stopper.current?.abort(), [])

  /** Where what the user wrote ends: before the signature, if the text still has it. */
  function ownEnd(text: string) {
    const signature = signatureBlock(signatureOf(signatures, draft.accountId, draft.from))
    const at = signature ? text.lastIndexOf(signature) : -1
    return at < 0 ? text.length : at
  }

  /** What a reply or forward of plain-text mail quotes: in the text itself, below the signature, which the AI is given apart. */
  function quotedBelow(text: string) {
    const signature = signatureBlock(signatureOf(signatures, draft.accountId, draft.from))
    const at = signature ? text.lastIndexOf(signature) : -1
    return at < 0 ? '' : text.slice(at + signature.length).trim()
  }

  /** ⌘J: what is selected in the text is rewritten, else what is written, else a message or a reply is written. */
  function openWriting() {
    if (!ai || writing) return
    const end = ownEnd(draft.text)
    const { selectionStart = 0, selectionEnd = 0 } = body.current ?? {}
    setWriteError(null)
    if (selectionEnd > selectionStart && selectionEnd <= end) return setWriting({ mode: 'selection', start: selectionStart, end: selectionEnd })
    setWriting({ mode: draft.text.slice(0, end).trim() ? 'rewrite' : draft.inReplyTo ? 'reply' : 'new', start: 0, end })
  }

  /** Asks AI to write as `instruction` says, showing its text in the draft as it comes; with `tidy`, tidying what was dictated. */
  async function write(instruction: string, given: Writing | null = writing, tidy = false) {
    if (!given) return
    const { mode, start, end } = given
    const before = draft.text
    const own = before.slice(0, ownEnd(before)).trimEnd()
    const stop = (stopper.current = new AbortController())
    const placed = (written: string) => before.slice(0, start) + (mode === 'selection' ? written : written.trim()) + before.slice(end)
    let written = ''
    let failed = false
    setRunning(true)
    setWriteError(null)
    try {
      const { accountId, from, to, cc, subject, quote, inReplyTo, forwarding } = draft
      const original = quote || !(inReplyTo || forwarding || draft.forward) ? '' : quotedBelow(before)
      // The mail it answers or passes on, by which the server keeps mail of an account left out of AI from the model.
      const asked: WriteRequest = { accountId, from, to, cc, subject, quote, ...(original && { original }), ...(inReplyTo && { inReplyTo }), ...(forwarding && { forwarding }), replying: Boolean(inReplyTo), instruction, tidy, ...(tidy && { names: names() }), text: mode === 'rewrite' || mode === 'selection' ? own : '', selected: mode === 'selection' ? before.slice(start, end) : '' }
      await apiStream('POST /api/ai/write', asked, stop.signal, (text) => {
        if (!text) return
        written += text
        setDraft((d) => ({ ...d, text: placed(written) }))
      })
    } catch (e) {
      failed = !stop.signal.aborted
      if (failed) setWriteError((e as Error).message)
    }
    setRunning(false)
    // Nothing worth keeping came back: the text is as it was, and the line says so.
    if (!stop.signal.aborted && !failed && !written.trim()) {
      if (written) setDraft((d) => ({ ...d, text: before }))
      return setWriteError(t('The model wrote nothing. Try again.'))
    }
    if (written) unwrite.current = { before, after: placed(written) }
    // What failed keeps the line open, saying why; what came before it stays in the text.
    if (stop.signal.aborted || failed || !written) return
    const caretAt = start + (mode === 'selection' ? written : written.trim()).length
    caret.current = [caretAt, caretAt]
    setWriting(null)
    body.current?.focus()
  }

  /** Esc: stops what AI is writing, keeping what came, and closes the line. */
  function closeWriting() {
    stopper.current?.abort()
    setRunning(false)
    setWriting(null)
    setWriteError(null)
    body.current?.focus()
  }

  return { writing, setWriting, running, writeError, setWriteError, unwrite, ownEnd, openWriting, write, closeWriting }
}

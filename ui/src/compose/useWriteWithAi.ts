import type * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { apiStream } from '../api'
import { type WriteMode } from '../ai/WriteBar'
import { signatureBlock, signatureOf } from './drafts'
import { type RichText } from './Editor'
import { t } from '../i18n'
import type { Draft } from '../../../server/api/compose.js'
import type { WriteRequest } from '../../../server/api/ai.js'

/** A Write with AI request: the mode and the text range `start`–`end` that the result replaces. */
export type Writing = { mode: WriteMode; start: number; end: number; tidy?: boolean }

type Scope = {
  ai: boolean
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  signatures: Record<string, string>
  body: React.RefObject<RichText | null>
  /** Caret position to apply once the text has changed. */
  caret: React.RefObject<[number, number] | null>
  /** Names that tidying should spell correctly. */
  names: () => string[]
}

/** Write with AI (⌘J): the instruction bar, and streaming the generated text into the draft. */
export function useWriteWithAi({ ai, draft, setDraft, signatures, body, caret, names }: Scope) {
  const [writing, setWriting] = useState<Writing | null>(null)
  const [running, setRunning] = useState(false)
  const [writeError, setWriteError] = useState<string | null>(null)
  const stopper = useRef<AbortController | null>(null)
  // The text before AI last wrote; ⌘Z restores it while the text is still as AI left it.
  const unwrite = useRef<{ before: string; after: string } | null>(null)

  useEffect(() => () => stopper.current?.abort(), [])

  /** Offset where the user's own text ends: before the signature, if the text still has it. */
  function ownEnd(text: string) {
    const signature = signatureBlock(signatureOf(signatures, draft.accountId, draft.from))
    const at = signature ? text.lastIndexOf(signature) : -1
    return at < 0 ? text.length : at
  }

  /** The quoted original of a plain-text reply or forward, which sits below the signature; sent to the AI separately. */
  function quotedBelow(text: string) {
    const signature = signatureBlock(signatureOf(signatures, draft.accountId, draft.from))
    const at = signature ? text.lastIndexOf(signature) : -1
    return at < 0 ? '' : text.slice(at + signature.length).trim()
  }

  /** ⌘J: rewrites the selection, else the whole text, else writes a new message or reply. */
  function openWriting() {
    if (!ai || writing) return
    const end = ownEnd(draft.text)
    const { selectionStart = 0, selectionEnd = 0 } = body.current ?? {}
    setWriteError(null)
    if (selectionEnd > selectionStart && selectionEnd <= end) return setWriting({ mode: 'selection', start: selectionStart, end: selectionEnd })
    setWriting({ mode: draft.text.slice(0, end).trim() ? 'rewrite' : draft.inReplyTo ? 'reply' : 'new', start: 0, end })
  }

  /** Streams AI's text for `instruction` into the draft; with `tidy`, cleans up dictated text instead. */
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
      // accountId lets the server withhold mail of accounts excluded from AI from the model.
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
    // Nothing usable came back: restore the text and report it.
    if (!stop.signal.aborted && !failed && !written.trim()) {
      if (written) setDraft((d) => ({ ...d, text: before }))
      return setWriteError(t('The model wrote nothing. Try again.'))
    }
    if (written) unwrite.current = { before, after: placed(written) }
    // After a failure the bar stays open with the error; text already streamed stays in the draft.
    if (stop.signal.aborted || failed || !written) return
    const caretAt = start + (mode === 'selection' ? written : written.trim()).length
    caret.current = [caretAt, caretAt]
    setWriting(null)
    body.current?.focus()
  }

  /** Esc: stops generation, keeps the text so far and closes the bar. */
  function closeWriting() {
    stopper.current?.abort()
    setRunning(false)
    setWriting(null)
    setWriteError(null)
    body.current?.focus()
  }

  /** Has AI tidy up the text in `given`'s range, such as just dictated text. */
  function tidyUp(given: Writing) {
    setWriteError(null)
    setWriting(given)
    write('', given, true)
  }

  /** ⌘Z right after AI wrote: restores the previous text, while the text is still as AI left it. */
  function undoWriting() {
    if (unwrite.current?.after !== draft.text) return false
    const { before } = unwrite.current
    unwrite.current = null
    setDraft((d) => ({ ...d, text: before }))
    return true
  }

  return { writing, running, writeError, ownEnd, openWriting, write, closeWriting, tidyUp, undoWriting }
}

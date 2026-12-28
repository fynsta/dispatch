import type * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { apiStream } from '../api'
import { type WriteMode } from '../ai/WriteBar'
import { ownEnd } from './signatures'
import type { RichText } from './editor/richText'
import { t } from '../i18n'
import { useUndoText } from './useUndoText'
import type { Draft } from '../../../server/api/compose.ts'
import type { WriteRequest } from '../../../server/api/ai.ts'
import { fittingAt } from '../../../server/text/markdown.ts'

export type Writing = { mode: WriteMode; start: number; end: number; tidy?: boolean }

type Scope = {
  ai: boolean
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  signature: string
  body: React.RefObject<RichText | null>
  caret: React.RefObject<[number, number] | null>
  names: () => string[]
}

export function useWriteWithAi({ ai, draft, setDraft, signature, body, caret, names }: Scope) {
  const [writing, setWriting] = useState<Writing | null>(null)
  const [running, setRunning] = useState(false)
  const [writeError, setWriteError] = useState<string | null>(null)
  const stopper = useRef<AbortController | null>(null)
  const unwrite = useUndoText(draft.text, setDraft)

  const [focusAsked, askFocus] = useState(0)
  const focusBody = () => askFocus((n) => n + 1)

  useEffect(() => () => stopper.current?.abort(), [])

  useEffect(() => {
    if (focusAsked) body.current?.focus()
  }, [focusAsked, body])

  const quotedBelow = (text: string) => text.slice(ownEnd(text, signature) + signature.length).trim()

  function openWriting() {
    if (!ai || writing) return
    const end = ownEnd(draft.text, signature)
    const { selectionStart = 0, selectionEnd = 0 } = body.current ?? {}
    setWriteError(null)
    if (selectionEnd > selectionStart && selectionEnd <= end) return setWriting({ mode: 'selection', start: selectionStart, end: selectionEnd })
    setWriting({ mode: draft.text.slice(0, end).trim() ? 'rewrite' : draft.inReplyTo ? 'reply' : 'new', start: 0, end })
  }

  function requestFor(instruction: string, { mode, start, end }: Writing, tidy: boolean): WriteRequest {
    const { accountId, from, to, cc, subject, quote, inReplyTo, forwarding, forward, text } = draft
    const original = quote || !(inReplyTo || forwarding || forward) ? '' : quotedBelow(text)
    const own = text.slice(0, ownEnd(text, signature)).trimEnd()
    return {
      accountId, from, to, cc, subject, quote, instruction, tidy,
      ...(original && { original }),
      ...(inReplyTo && { inReplyTo }),
      ...(forwarding && { forwarding }),
      ...(tidy && { names: names() }),
      replying: Boolean(inReplyTo),
      text: mode === 'rewrite' || mode === 'selection' ? own : '',
      selected: mode === 'selection' ? text.slice(start, end) : '',
    }
  }

  async function write(instruction: string, given: Writing | null = writing, tidy = false) {
    if (!given) return
    const { mode, start, end } = given
    const before = draft.text
    const stop = (stopper.current = new AbortController())
    const fitting = (written: string) => fittingAt(before.slice(0, start), mode === 'selection' ? written : written.trim())
    const placed = (written: string) => before.slice(0, start) + fitting(written) + before.slice(end)
    let written = ''
    let failed = false
    setRunning(true)
    setWriteError(null)
    try {
      await apiStream('POST /api/ai/write', requestFor(instruction, given, tidy), stop.signal, (text) => {
        if (!text) return
        written += text
        setDraft((d) => ({ ...d, text: placed(written) }))
      })
    } catch (e) {
      failed = !stop.signal.aborted
      if (failed) setWriteError((e as Error).message)
    }
    setRunning(false)
    if (!stop.signal.aborted && !failed && !written.trim()) {
      if (written) setDraft((d) => ({ ...d, text: before }))
      return setWriteError(t('The model wrote nothing. Try again.'))
    }
    if (written) unwrite.took(before, placed(written))
    if (stop.signal.aborted || failed || !written) return
    const caretAt = start + fitting(written).length
    caret.current = [caretAt, caretAt]
    setWriting(null)
    focusBody()
  }

  function closeWriting() {
    stopper.current?.abort()
    setRunning(false)
    setWriting(null)
    setWriteError(null)
    focusBody()
  }

  function tidyUp(given: Writing) {
    setWriteError(null)
    setWriting(given)
    write('', given, true)
  }

  return { writing, running, writeError, openWriting, write, closeWriting, tidyUp, undoWriting: unwrite.undo }
}

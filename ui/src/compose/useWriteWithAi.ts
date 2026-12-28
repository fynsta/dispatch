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
import { fittingAt, PICTURES } from '../../../server/text/markdown.ts'

export type Writing = { mode: WriteMode; start: number; end: number; tidy?: boolean }

type Scope = {
  ai: boolean
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  signature: string
  body: React.RefObject<RichText | null>
  caret: React.RefObject<[number, number] | null>
  names: () => string[]
  unqueue: () => void
}

const picturesIn = (text: string) => new Set([...text.matchAll(PICTURES)].map(([, , src]) => src))

function withPicturesOf(before: string, text: string): string {
  const known = picturesIn(before)
  const kept = text.replace(PICTURES, (picture, _name, src) => (known.has(src) ? picture : ''))
  return kept === text ? text : withPicturesOf(before, kept)
}

export function useWriteWithAi({ ai, draft, setDraft, signature, body, caret, names, unqueue }: Scope) {
  const [writing, setWriting] = useState<Writing | null>(null)
  const [running, setRunning] = useState(false)
  const [writeError, setWriteError] = useState<string | null>(null)
  const stopper = useRef<AbortController | null>(null)
  const unwrite = useUndoText(draft.text, setDraft)

  const [focusAsked, askFocus] = useState(0)
  const focusBody = () => askFocus((n) => n + 1)

  const finishing = useRef<PromiseWithResolvers<void> | null>(null)
  const finished = async () => finishing.current?.promise

  useEffect(() => () => stopper.current?.abort(), [])

  useEffect(() => {
    if (running) return
    finishing.current?.resolve()
    finishing.current = null
  }, [running])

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

  function refuse(error: string) {
    unqueue()
    setWriteError(error)
  }

  async function write(instruction: string, given: Writing | null = writing, tidy = false) {
    if (!given) return
    const { mode, start, end } = given
    const before = draft.text
    const [above, below] = [before.slice(0, start), before.slice(end)]
    const stop = (stopper.current = new AbortController())
    const placed = (written: string) => withPicturesOf(before, above + fittingAt(above, mode === 'selection' ? written : written.trim()) + below)
    let written = ''
    let failed = false
    finishing.current ??= Promise.withResolvers()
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
      if (failed) refuse((e as Error).message)
    }
    setRunning(false)
    if (!stop.signal.aborted && !failed && !written.trim()) {
      if (written) setDraft((d) => ({ ...d, text: before }))
      return refuse(t('The model wrote nothing. Try again.'))
    }
    if (written) unwrite.took(before, placed(written))
    if (stop.signal.aborted || failed || !written) return
    const caretAt = placed(written).length - below.length
    caret.current = [caretAt, caretAt]
    setWriting(null)
    focusBody()
  }

  function closeWriting() {
    stopper.current?.abort()
    if (running) unqueue()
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

  return { writing, running, finished, writeError, openWriting, write, closeWriting, tidyUp, undoWriting: unwrite.undo }
}

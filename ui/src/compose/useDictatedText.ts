import type * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useDictation } from '../voice/Dictation'
import { commandEdit, fitted, languageOf, type Command } from '../voice/spoken'
import { addressIn } from '../../../server/text/addresses.ts'
import type { RichText } from './Editor'
import type { Edit } from './rich'
import type { Writing } from './useWriteWithAi'
import type { Draft } from '../../../server/api/compose.js'
import type { VoiceState } from '../../../server/api/voice.js'

type Scope = {
  voice?: VoiceState
  ai: boolean
  /** Starts listening on open. */
  listen: boolean
  draft: Draft
  latest: React.RefObject<Draft>
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  body: React.RefObject<RichText | null>
  subject: React.RefObject<HTMLInputElement | null>
  /** Whether the caret was placed in the body yet. */
  placed: React.RefObject<boolean>
  /** The quoted conversation's text, whose language dictation expects. */
  quoteText: string
  names: () => string[]
  apply: (edit: Edit) => void
  tidyUp: (given: Writing) => void
}

/**
 * Dictation (⌘D): heard text is inserted at the caret in the body or subject, one phrase at a time, so ⌘Z undoes a
 * phrase while listening; after stopping, ⌘Z undoes all of it, like AI-written text.
 */
export function useDictatedText({ voice, ai, listen, draft, latest, setDraft, body, subject, placed, quoteText, names, apply, tidyUp }: Scope) {
  const into = useRef<'body' | 'subject'>('body')
  // Each phrase's inserted text and position; "delete that" removes the latest while it is still there.
  const said = useRef<{ from: number; text: string }[]>([])
  const dictated = useRef<{ before: string; start: number; end: number; words: number } | null>(null)
  const undictate = useRef<{ before: string; after: string } | null>(null)
  const [afterword, setAfterword] = useState<{ words: number; start: number; end: number } | null>(null)

  const d = useDictation({
    voice,
    hint: languageOf(quoteText) ?? languageOf(draft.text),
    person: addressIn(draft.to.split(',')[0] ?? '') || undefined,
    names,
    onWords: hear,
    onCommand: obey,
    onStart() {
      setAfterword(null)
      undictate.current = null
      said.current = []
      into.current = document.activeElement === subject.current ? 'subject' : 'body'
      const area = body.current
      if (into.current === 'body' && area && document.activeElement !== area) {
        area.focus()
        if (!placed.current) ((placed.current = true), area.setSelectionRange(0, 0))
      }
      const at = area?.selectionEnd ?? 0
      dictated.current = { before: latest.current.text, start: at, end: at, words: 0 }
    },
    onEnd() {
      const done = dictated.current
      dictated.current = null
      if (!done?.words) return
      undictate.current = { before: done.before, after: latest.current.text }
      setAfterword({ words: done.words, start: done.start, end: done.end })
      if (voice?.tidy === 'always' && ai) tidy(done)
    },
  })

  // The post-dictation summary stays for 12 seconds, then disappears.
  useEffect(() => {
    if (!afterword) return
    const timer = setTimeout(() => setAfterword(null), 12_000)
    return () => clearTimeout(timer)
  }, [afterword])

  function hear(text: string) {
    const words = text.trim().split(/\s+/).length
    if (dictated.current) dictated.current.words += words
    if (into.current === 'subject') return setDraft((d) => ({ ...d, subject: (d.subject + fitted(d.subject, text)).replace(/[.]$/, '') }))
    const area = body.current
    if (!area) return
    const at = area.selectionEnd
    const insert = fitted(area.value.slice(0, at), text)
    said.current.push({ from: at, text: insert })
    apply({ from: at, to: at, insert, select: [at + insert.length, at + insert.length] })
    if (dictated.current) dictated.current.end = at + insert.length
  }

  function obey(command: Exclude<Command, 'stop'>) {
    const area = body.current
    if (into.current !== 'body' || !area) return
    if (command === 'delete') {
      const last = said.current.pop()
      if (!last || area.value.slice(last.from, last.from + last.text.length) !== last.text) return
      if (dictated.current) dictated.current.words = Math.max(0, dictated.current.words - last.text.trim().split(/\s+/).length)
      return apply({ from: last.from, to: last.from + last.text.length, insert: '', select: [last.from, last.from] })
    }
    const at = area.selectionEnd
    const { remove, insert } = commandEdit(area.value.slice(0, at), command)
    said.current.push({ from: at - remove, text: insert })
    apply({ from: at - remove, to: at, insert, select: [at - remove + insert.length, at - remove + insert.length] })
    if (dictated.current) dictated.current.end = at - remove + insert.length
  }

  /** ⌘J right after dictating: sends the dictated text to Write with AI to clean up (fillers like "ähm") in the user's style. */
  function tidy(done: { start: number; end: number } | null = undictate.current?.after === latest.current.text ? afterword : null) {
    if (!ai || !done || done.end <= done.start) return
    setAfterword(null)
    tidyUp({ mode: 'selection', start: done.start, end: done.end, tidy: true })
  }

  /** ⌘Z after dictation has stopped: undoes everything it wrote, while the text is still as dictation left it. */
  function undoDictation() {
    if (d.phase !== 'idle' || undictate.current?.after !== draft.text) return false
    const { before } = undictate.current
    undictate.current = null
    setAfterword(null)
    setDraft((d) => ({ ...d, text: before }))
    return true
  }

  // A reply by voice starts listening on open, once the caret is placed.
  useEffect(() => {
    if (listen) d.start()
  }, [])

  return { d, afterword, tidy, undoDictation }
}

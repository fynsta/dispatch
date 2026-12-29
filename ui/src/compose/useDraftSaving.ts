import type * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { call } from '../api'
import { t } from '../i18n'
import { signatureBlockOf, withoutSignature } from './signatures'
import { ownText } from './forgotten'
import type { Draft, Saved } from '../../../server/api/compose.ts'
import { SECOND_MS } from '../../../server/text/dates.ts'

export type Stored = { saved?: Saved; kept?: boolean }

const contentOf = (d: Draft) => JSON.stringify({ ...d, saved: undefined, newer: undefined })

type Scope = {
  initial: Draft
  draft: Draft
  latest: React.RefObject<Draft>
  forwarding: boolean
  signatures: Record<string, string>
  certified: (d: Draft) => boolean
  windowed: boolean
  onClose: (stored?: Promise<Stored>) => void
}

export function useDraftSaving({ initial, draft, latest, forwarding, signatures, certified, windowed, onClose }: Scope) {
  const [notice, setStatus] = useState('')
  const [notSaved, setNotSaved] = useState('')
  const saved = useRef(initial.saved)
  const lastSaved = useRef((initial.saved && !initial.newer) || forwarding ? contentOf(initial) : '')
  const saving = useRef(Promise.resolve())
  const savingNow = useRef(false)
  const done = useRef(false)
  const kept = initial.kept ?? ''

  const isEmpty = (d: Draft) => {
    const answering = Boolean(initial.inReplyTo || initial.forwarding || initial.forward)
    const { prefilled } = initial
    const filledIn = prefilled ?? (answering ? initial : undefined)
    const given = (field: 'to' | 'cc' | 'bcc' | 'subject') => !d[field] || d[field] === filledIn?.[field]
    const filesGiven = d.attachments.every((file) => prefilled?.files.includes(file.filename))
    const signature = signatureBlockOf(signatures, d)
    const own = (answering ? ownText : withoutSignature)(d.text, signature).trim()
    return given('to') && given('cc') && given('bcc') && given('subject') && filesGiven && (d.text.trim() === signature.trim() || !own || own === prefilled?.text.trim())
  }

  useEffect(() => {
    const timer = setTimeout(() => save(draft), 2 * SECOND_MS)
    return () => clearTimeout(timer)
  }, [draft])

  const keptHere = useRef(Boolean(kept) && !isEmpty(initial))
  useEffect(() => {
    if (!kept) return
    const timer = setTimeout(() => done.current || (isEmpty(draft) ? keptHere.current && unkeep() : keep(draft)), 400)
    return () => clearTimeout(timer)
  }, [draft])

  const newerThanSaved = (d: Draft) => ((saved.current || savingNow.current) && contentOf(d) !== lastSaved.current) || undefined

  const keep = (d: Draft, open = true) => {
    keptHere.current = true
    return call('POST /api/kept', { id: kept, draft: { ...d, protect: undefined, saved: saved.current, newer: newerThanSaved(d) }, open }).catch(() => {})
  }
  const unkeep = () => {
    keptHere.current = false
    return kept && call('DELETE /api/kept/:id', { id: kept }).catch(() => {})
  }

  async function unsave() {
    if (!saved.current) return
    try {
      await call('POST /api/drafts/discard', { ...saved.current, ...(kept && { kept }) })
      saved.current = undefined
      lastSaved.current = ''
      setNotSaved('')
    } catch {}
  }

  function save(d: Draft, last = false) {
    saving.current = saving.current.then(async () => {
      if (done.current && !last) return
      if (isEmpty(d)) return unsave()
      const content = contentOf(d)
      if (content === lastSaved.current) return
      savingNow.current = true
      try {
        saved.current = await call('POST /api/drafts', { ...d, ...(!certified(d) && { encrypt: undefined }), protect: undefined, saved: saved.current })
        lastSaved.current = content
        setNotSaved('')
      } catch (e) {
        if (!kept) setNotSaved(t('Not saved: {error}', { error: (e as Error).message }))
      } finally {
        savingNow.current = false
      }
    })
    return saving.current
  }

  function arrived(d: Draft, withFiles: Draft) {
    if (!saved.current && contentOf(d) === lastSaved.current) lastSaved.current = contentOf(withFiles)
  }

  function going(d: Draft, sent: Draft): [Draft, Promise<Saved | undefined>] {
    done.current = true
    if (kept) keep(d)
    return [{ ...sent, saved: saved.current, newer: newerThanSaved(d) }, saving.current.then(() => saved.current)]
  }

  async function handOver(now: Draft) {
    await save(now)
    done.current = true
    const d = latest.current
    if (kept) await keep(d)
    return { ...d, saved: saved.current, newer: newerThanSaved(d) }
  }

  async function close() {
    const d = latest.current
    done.current = true
    if (windowed && kept) {
      if (isEmpty(d)) await Promise.all([unkeep(), call('POST /api/drafts/discard', { ...saved.current, kept }).catch(() => {})])
      else await (contentOf(d) === lastSaved.current ? unkeep() : keep(d, false))
      return onClose()
    }
    const stored = save(d, true).then(async (): Promise<Stored> => {
      const inDrafts = contentOf(d) === lastSaved.current || isEmpty(d)
      if (inDrafts) unkeep()
      else if (kept) await keep(d, false)
      return inDrafts || !kept ? { saved: saved.current } : { saved: saved.current, kept: true }
    })
    onClose(stored)
  }

  async function discard(also: () => Promise<unknown>[]) {
    done.current = true
    const copy = kept ? call('POST /api/drafts/discard', { ...saved.current, kept }) : saving.current.then(() => saved.current && call('POST /api/drafts/discard', saved.current))
    const asked = Promise.all([copy, ...also(), unkeep()]).catch(() => {})
    if (windowed) await asked
    onClose()
  }

  return { status: notSaved || notice, setStatus, saved, isEmpty, arrived, going, handOver, close, discard }
}

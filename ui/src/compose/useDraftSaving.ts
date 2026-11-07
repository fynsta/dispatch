import type * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { call } from '../api'
import { t } from '../i18n'
import { signatureBlock, signatureOf } from './drafts'
import { ownText } from './forgotten'
import type { Draft, Saved } from '../../../server/api/compose.js'

/** Where a closed draft ended up: saved in Drafts, or kept locally until Drafts can take it. */
export type Stored = { saved?: Saved; kept?: boolean }

export const contentOf = (d: Draft) => JSON.stringify({ ...d, saved: undefined, newer: undefined })

type Scope = {
  initial: Draft
  draft: Draft
  latest: React.RefObject<Draft>
  /** Whether the draft opened with a forward's files on their way, which are in Drafts already. */
  forwarding: boolean
  signatures: Record<string, string>
  /** Whether the account can encrypt from the draft's from address, as sending would. */
  certified: (d: Draft) => boolean
  windowed: boolean
  onClose: (stored?: Promise<Stored>) => void
}

/**
 * Saving the draft: to the account's Drafts folder two seconds after each change, one save at a time, and to a local
 * copy a moment after each change so typed text survives a quit or an unreachable Drafts folder.
 */
export function useDraftSaving({ initial, draft, latest, forwarding, signatures, certified, windowed, onClose }: Scope) {
  const [status, setStatus] = useState('')
  const saved = useRef(initial.saved)
  // The content last saved to Drafts, to detect changes. The opening content counts as saved only if it is already in
  // Drafts: a draft with `saved` (and not `newer`), or a forward with attachments. A message sent before its first
  // save and then taken back, one kept locally or taken off the schedule, a link's or a template's is saved even if
  // unchanged, as is one with text newer than its Drafts copy. An untouched forward isn't saved until edited.
  const lastSaved = useRef((initial.saved && !initial.newer) || forwarding ? contentOf(initial) : '')
  const saving = useRef(Promise.resolve())
  // Whether a save to Drafts is in flight, whose copy Drafts may soon have.
  const savingNow = useRef(false)
  const done = useRef(false)
  const kept = initial.kept ?? ''

  /**
   * Whether nothing has been written: no recipients, subject or files, and no text beyond the signature and the quoted
   * or forwarded mail, whichever sender is chosen. A reply's or forward's prefilled recipients, subject and quote don't
   * count as written; words below the signature do, and in a new message so does a quote.
   */
  const isEmpty = (d: Draft) => {
    const answering = Boolean(initial.inReplyTo || initial.forwarding || initial.forward)
    const given = (field: 'to' | 'cc' | 'bcc' | 'subject') => !d[field] || (answering && d[field] === initial[field])
    const signature = signatureBlock(signatureOf(signatures, d.accountId, d.from))
    const text = signature ? d.text.replace(signature, '') : d.text
    return given('to') && given('cc') && given('bcc') && given('subject') && !d.attachments.length && (d.text.trim() === signature.trim() || !(answering ? ownText(text) : text).trim())
  }

  useEffect(() => {
    const timer = setTimeout(() => save(draft), 2000)
    return () => clearTimeout(timer)
  }, [draft])

  // If the draft is emptied again, the local copy is deleted so a quit leaves nothing to save to Drafts.
  const keptHere = useRef(Boolean(kept) && !isEmpty(initial))
  useEffect(() => {
    if (!kept) return
    const timer = setTimeout(() => done.current || (isEmpty(draft) ? keptHere.current && unkeep() : keep(draft)), 400)
    return () => clearTimeout(timer)
  }, [draft])

  /** Marks `d` as newer than its Drafts copy when Drafts holds older text or a save is in flight; whoever reopens it is told. */
  const newerThanSaved = (d: Draft) => ((saved.current || savingNow.current) && contentOf(d) !== lastSaved.current) || undefined

  // As in Drafts, the password isn't kept.
  const keep = (d: Draft, open = true) => {
    keptHere.current = true
    return call('POST /api/kept', { id: kept, draft: { ...d, protect: undefined, saved: saved.current, newer: newerThanSaved(d) }, open }).catch(() => {})
  }
  const unkeep = () => {
    keptHere.current = false
    return kept && call('DELETE /api/kept/:id', { id: kept }).catch(() => {})
  }

  /**
   * Deletes the Drafts copy of a draft that has been emptied again, instead of saving it empty, whichever account it is
   * from now; later text goes into a new copy. If Drafts can't delete it now, it is retried on the next save.
   */
  async function unsave() {
    if (!saved.current) return
    try {
      // Sends the kept ID so the server forgets the copies it saved.
      await call('POST /api/drafts/discard', { ...saved.current, ...(kept && { kept }) })
      saved.current = undefined
      lastSaved.current = ''
      setStatus('')
    } catch {}
  }

  /** Queues a save to Drafts after any save in flight; `last` marks the final save on close, after which no more run. */
  function save(d: Draft, last = false) {
    saving.current = saving.current.then(async () => {
      if (done.current && !last) return
      if (isEmpty(d)) return unsave()
      const content = contentOf(d)
      if (content === lastSaved.current) return
      savingNow.current = true
      try {
        // Encrypted only when the account has a certificate for the from address, as when sending.
        // The password is never saved.
        saved.current = await call('POST /api/drafts', { ...d, ...(!certified(d) && { encrypt: undefined }), protect: undefined, saved: saved.current })
        lastSaved.current = content
        setStatus('')
      } catch (e) {
        // A locally kept draft is moved to Drafts later, so no error is shown.
        if (!kept) setStatus(t('Not saved: {error}', { error: (e as Error).message }))
      } finally {
        savingNow.current = false
      }
    })
    return saving.current
  }

  /** Counts files that arrived in an untouched forward as saved, since they are what Drafts already holds. */
  function arrived(d: Draft, withFiles: Draft) {
    if (!saved.current && contentOf(d) === lastSaved.current) lastSaved.current = contentOf(withFiles)
  }

  /**
   * Stops saving for a send of `d` as `sent`: the message to send, plus a promise of its Drafts copy (after any save in
   * flight) for the app to delete, since sending empties it. The local copy is kept until the message has gone.
   */
  function going(d: Draft, sent: Draft): [Draft, Promise<Saved | undefined>] {
    done.current = true
    if (kept) keep(d)
    return [{ ...sent, saved: saved.current, newer: newerThanSaved(d) }, saving.current.then(() => saved.current)]
  }

  /** Saves `now` and stops, handing back the latest draft (with text typed while saving) to continue in its own window. */
  async function handOver(now: Draft) {
    await save(now)
    done.current = true
    const d = latest.current
    if (kept) await keep(d)
    return { ...d, saved: saved.current, newer: newerThanSaved(d) }
  }

  /** Closes and keeps the draft in Drafts; if Drafts can't take it now (offline), it is kept locally and moved there later. */
  async function close() {
    const d = latest.current
    done.current = true
    // A separate window closes as soon as it has handed the draft to the local store, which saves it to Drafts.
    // An emptied draft is discarded: the server removes its Drafts copy, including one from a save in flight.
    if (windowed && kept) {
      if (isEmpty(d)) await Promise.all([unkeep(), call('POST /api/drafts/discard', { ...saved.current, kept }).catch(() => {})])
      else await (contentOf(d) === lastSaved.current ? unkeep() : keep(d, false))
      return onClose()
    }
    const stored = save(d, true).then(async (): Promise<Stored> => {
      // An empty draft is not kept locally.
      const inDrafts = contentOf(d) === lastSaved.current || isEmpty(d)
      if (inDrafts) unkeep()
      else if (kept) await keep(d, false)
      return inDrafts || !kept ? { saved: saved.current } : { saved: saved.current, kept: true }
    })
    onClose(stored)
  }

  /** Closes at once; the server deletes the Drafts copy, including the newest one from a save in flight, as well as what `also` asks. */
  async function discard(also: () => Promise<unknown>[]) {
    done.current = true
    const copy = kept ? call('POST /api/drafts/discard', { ...saved.current, kept }) : saving.current.then(() => saved.current && call('POST /api/drafts/discard', saved.current))
    // A separate window waits for the server before closing.
    const asked = Promise.all([copy, ...also(), unkeep()]).catch(() => {})
    if (windowed) await asked
    onClose()
  }

  return { status, setStatus, saved, isEmpty, arrived, going, handOver, close, discard }
}

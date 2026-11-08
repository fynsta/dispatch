import type * as React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { takesNoReplies } from '../../../server/text/addresses.ts'
import { listed, t, tn } from '../i18n'
import { loadContacts } from './AddressInput'
import { addressedTo, isRecipient, recipients } from './drafts'
import { type RichText } from './Editor'
import { mentionsAttachment } from './forgotten'
import { fixed, nudgeFor, without, type Nudge } from './nudges'
import type { Account } from '../../../server/api/accounts.js'
import type { Attachment, ClosedLink, Draft } from '../../../server/api/compose.js'
import type { Contact } from '../../../server/api/people.js'

/** What to confirm before sending, and whether the send is now or at a time still to be picked; `done` also marks the conversation done. */
export type Asking = { about: 'refused' | 'noreply' | 'attachment' | 'size' | 'documents' | 'subject' | Nudge['about']; nudge?: Nudge; then: 'send' | 'later'; done?: boolean }

type Scope = {
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  asking: Asking | null
  setAsking: React.Dispatch<React.SetStateAction<Asking | null>>
  own: Account | undefined
  fromAddress: string
  /** Every address the user sends from. */
  ownAddresses: string[]
  /** Whether to ask before a reply reaches many people or a list, has a mistyped address or an outsider. */
  nudges: boolean
  arriving: string[]
  uploading: Attachment[]
  tooLarge: boolean
  notShared: ClosedLink[]
  encrypting: boolean
  unencryptable: { problem: string } | null
  body: React.RefObject<RichText | null>
  subject: React.RefObject<HTMLInputElement | null>
  files: React.RefObject<HTMLInputElement | null>
}

/** The checks before sending: whether the recipients are addresses, and what to confirm, with the answers that fix it. */
export function usePreSendQuestions(scope: Scope) {
  const { draft, setDraft, asking, setAsking, own, fromAddress, ownAddresses, nudges, arriving, uploading, tooLarge, notShared, encrypting, unencryptable, body, subject, files } = scope
  // Questions the user already answered with "send anyway".
  const waived = useRef(new Set<Asking['about']>())
  // The recipient problem found when sending; cleared when the recipients change.
  const [addressError, setAddressError] = useState('')

  // Editing the message dismisses any pending question.
  useEffect(() => setAsking(null), [draft.text, draft.subject, draft.attachments])
  // A "send anyway" for oversized files is forgotten when the attachments change.
  useEffect(() => void waived.current.delete('size'), [draft.attachments])

  // Contacts used to detect mistyped addresses, loaded once.
  const [contacts, setContacts] = useState<Contact[]>([])
  useEffect(() => void (nudges && loadContacts().then(setContacts)), [nudges])

  // No-reply recipients (such as a shop's noreply@), confirmed before sending.
  const noReply = useMemo(() => [...new Set(addressedTo(draft).filter(takesNoReplies))], [draft.to, draft.cc, draft.bcc])

  // Exchange refused the last send from this shared mailbox and the draft is from its own address; it may refuse again.
  const refused = own?.sendRefused && (!draft.from || draft.from.toLowerCase() === own.email) ? own : undefined

  function addressed() {
    const entries = [draft.to, draft.cc, draft.bcc].flatMap(recipients)
    const wrong = entries.filter((e) => !isRecipient(e))
    if (!entries.length) setAddressError(t('Add at least one recipient.'))
    else if (wrong.length) {
      const addresses = listed(wrong.map((w) => t('“{address}”', { address: w })))
      setAddressError(tn(wrong.length, '{addresses} isn’t an email address.', '{addresses} aren’t email addresses.', { addresses }))
    } else if (encrypting && unencryptable) setAddressError(t('It can’t be encrypted. {problem}', { problem: unencryptable.problem }))
    else return true
    return false
  }

  /**
   * The first thing to confirm before sending, if any. Checked in order: a refused shared mailbox, no-reply recipients,
   * nudges, oversized files, a mentioned but missing attachment, inaccessible linked documents, a missing subject.
   */
  function concern(): Pick<Asking, 'about' | 'nudge'> | undefined {
    if (!waived.current.has('refused') && refused) return { about: 'refused' }
    if (!waived.current.has('noreply') && noReply.length) return { about: 'noreply' }
    const nudge = nudges ? nudgeFor(draft, { own: [fromAddress, ...ownAddresses], contacts, waived: waived.current }) : undefined
    if (nudge) return { about: nudge.about, nudge }
    const attached = draft.attachments.some((a) => !a.cid) || arriving.length > 0
    if (!waived.current.has('size') && tooLarge && !uploading.length) return { about: 'size' }
    if (!waived.current.has('attachment') && !attached && mentionsAttachment(draft.text)) return { about: 'attachment' }
    if (!waived.current.has('documents') && notShared.length) return { about: 'documents' }
    if (!waived.current.has('subject') && !draft.subject.trim()) return { about: 'subject' }
  }

  /** Answers "send anyway": the question isn't asked again for this message. */
  const waive = (about: Asking['about']) => {
    waived.current.add(about)
    setAsking(null)
  }

  /** Dismisses the question, changes the draft as `change` says and returns to writing. */
  function answer(change: (d: Draft) => Draft) {
    setAsking(null)
    setDraft(change)
    body.current?.focus()
  }

  const removeNoReply = () => answer((d) => ({ ...d, to: without(d.to, noReply), cc: without(d.cc, noReply), bcc: without(d.bcc, noReply) }))

  /** Removes the largest attachment. */
  function removeLargest() {
    const files = draft.attachments.filter((a) => !a.cid)
    const largestFile = files.reduce((a, b) => (b.size > a.size ? b : a), files[0])
    answer((d) => ({ ...d, attachments: d.attachments.filter((a) => a !== largestFile) }))
  }

  // Applies the current nudge's fix; undefined when the nudge has no fix.
  const nudgeFixed = asking?.nudge && fixed(draft, asking.nudge)
  const fixNudge = nudgeFixed ? () => answer((d) => ({ ...d, ...nudgeFixed })) : undefined

  /** Dismisses the question and focuses the field where the problem can be fixed (or opens the file picker). */
  function backTo(where: 'body' | 'subject' | 'files') {
    setAsking(null)
    // Focus the body so keys keep working in the composer after the file picker closes.
    const field = where === 'subject' ? subject : body
    field.current?.focus()
    if (where === 'files') files.current?.click()
  }

  return { addressError, setAddressError, addressed, concern, waive, noReply, refused, removeNoReply, removeLargest, fixNudge, backTo }
}

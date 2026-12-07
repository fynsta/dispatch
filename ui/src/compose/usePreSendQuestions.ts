import type * as React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { addressedTo, entriesIn, isRecipient, isRobot, lineWithout } from '../../../server/text/addresses.ts'
import { listed, t, tn } from '../i18n'
import { loadContacts } from '../people/suggestions'
import { type RichText } from './Editor'
import { mentionsAttachment } from './forgotten'
import { filesOf, largestFile, withoutFile } from './largest'
import { fixed, nudgeFor, type Nudge } from './nudges'
import type { Account } from '../../../server/api/accounts.js'
import type { Attachment, ClosedLink, Draft } from '../../../server/api/compose.js'
import type { Person } from '../../../server/api/mail.js'
import type { Contact } from '../../../server/api/people.js'

export type Asking = { about: 'refused' | 'noreply' | 'attachment' | 'size' | 'documents' | 'subject' | Nudge['about']; nudge?: Nudge; then: 'send' | 'later'; done?: boolean }

type Scope = {
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  asking: Asking | null
  setAsking: React.Dispatch<React.SetStateAction<Asking | null>>
  sendingAccount: Account | undefined
  fromAddress: string
  isOwn: (p: Person) => boolean
  nudges: boolean
  arriving: string[]
  uploading: Attachment[]
  tooLarge: boolean
  notShared: ClosedLink[]
  encrypting: boolean
  unencryptable: { problem: string } | null
  body: React.RefObject<RichText | null>
  subject: React.RefObject<HTMLInputElement | null>
  pickFiles: () => void
}

export function usePreSendQuestions(scope: Scope) {
  const { draft, setDraft, asking, setAsking, sendingAccount, fromAddress, isOwn, nudges, arriving, uploading, tooLarge, notShared, encrypting, unencryptable, body, subject, pickFiles } = scope
  const waived = useRef(new Set<Asking['about']>())
  const [addressError, setAddressError] = useState('')

  useEffect(() => void setAsking(null), [draft.text, draft.subject, draft.attachments])
  useEffect(() => void waived.current.delete('size'), [draft.attachments])

  const [contacts, setContacts] = useState<Contact[]>([])
  useEffect(() => void (nudges && loadContacts().then(setContacts)), [nudges])

  const noReply = useMemo(() => [...new Set(addressedTo(draft).filter(isRobot))], [draft.to, draft.cc, draft.bcc])

  const refused = sendingAccount?.sendRefused && (!draft.from || draft.from.toLowerCase() === sendingAccount.email) ? sendingAccount : undefined

  function addressed() {
    const entries = [draft.to, draft.cc, draft.bcc].flatMap((line) => entriesIn(line ?? ''))
    const wrong = entries.filter((e) => !isRecipient(e))
    if (!entries.length) setAddressError(t('Add at least one recipient.'))
    else if (wrong.length) {
      const addresses = listed(wrong.map((w) => t('“{address}”', { address: w })))
      setAddressError(tn(wrong.length, '{addresses} isn’t an email address.', '{addresses} aren’t email addresses.', { addresses }))
    } else if (encrypting && unencryptable) setAddressError(t('It can’t be encrypted. {problem}', { problem: unencryptable.problem }))
    else return true
    return false
  }

  function concern(): Pick<Asking, 'about' | 'nudge'> | undefined {
    if (!waived.current.has('refused') && refused) return { about: 'refused' }
    if (!waived.current.has('noreply') && noReply.length) return { about: 'noreply' }
    const nudge = nudges ? nudgeFor(draft, { from: fromAddress, isOwn, contacts, waived: waived.current }) : undefined
    if (nudge) return { about: nudge.about, nudge }
    const attached = filesOf(draft.attachments).length > 0 || arriving.length > 0
    if (!waived.current.has('size') && tooLarge && !uploading.length) return { about: 'size' }
    if (!waived.current.has('attachment') && !attached && mentionsAttachment(draft.text)) return { about: 'attachment' }
    if (!waived.current.has('documents') && notShared.length) return { about: 'documents' }
    if (!waived.current.has('subject') && !draft.subject.trim()) return { about: 'subject' }
  }

  const waive = (about: Asking['about']) => {
    waived.current.add(about)
    setAsking(null)
  }

  function answer(change: (d: Draft) => Draft) {
    setAsking(null)
    setDraft(change)
    body.current?.focus()
  }

  const removeNoReply = () => answer((d) => ({ ...d, to: lineWithout(d.to, noReply), cc: lineWithout(d.cc, noReply), bcc: lineWithout(d.bcc, noReply) }))

  function removeLargest() {
    const largest = largestFile(draft)
    if (largest) answer((d) => withoutFile(d, largest))
  }

  const nudgeFixed = asking?.nudge && fixed(draft, asking.nudge)
  const fixNudge = nudgeFixed ? () => answer((d) => ({ ...d, ...nudgeFixed })) : undefined

  function backTo(where: 'body' | 'subject' | 'files') {
    setAsking(null)
    const field = where === 'subject' ? subject : body
    field.current?.focus()
    if (where === 'files') pickFiles()
  }

  return { addressError, setAddressError, addressed, concern, waive, noReply, refused, removeNoReply, removeLargest, fixNudge, backTo }
}

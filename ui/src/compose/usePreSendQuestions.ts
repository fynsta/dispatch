import type * as React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { addressedTo, entriesIn, isRobot, lineWithout } from '../../../server/text/addresses.ts'
import { t } from '../i18n'
import { notAddresses } from '../people/notAddresses'
import { loadContacts } from '../people/suggestions'
import type { RichText } from './editor/richText'
import { mentionsAttachment } from './forgotten'
import { filesOf, largestFile, withoutFile } from './attachments'
import { nudgeKey } from './nudgeAsk'
import { fixed, nudgesFor, type Nudge } from './nudges'
import { eachLine, RECIPIENT_FIELDS, type RecipientField } from './recipients'
import type { Sender } from './senders'
import type { Account } from '../../../server/api/accounts.ts'
import type { ClosedLink, Draft } from '../../../server/api/compose.ts'
import type { Attachment } from '../../../server/api/files.ts'
import type { Person } from '../../../server/api/person.ts'
import type { Contact } from '../../../server/api/people.ts'

export type Concern = { about: 'refused' | 'noreply' | 'attachment' | 'size' | 'documents' | 'subject' | Nudge['about']; nudge?: Nudge }

export type Asking = { concerns: Concern[]; then: 'send' | 'later'; done?: boolean }

type Scope = {
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  signature: string
  setAsking: React.Dispatch<React.SetStateAction<Asking | null>>
  sendingAccount: Account | undefined
  fromAddress: string
  senderFor: (address: string) => Sender | undefined
  sendAs: (sender: Sender) => void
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
  goToRecipients: (field: RecipientField) => void
  pickFiles: () => void
}

export function usePreSendQuestions(scope: Scope) {
  const { draft, setDraft, signature, setAsking, sendingAccount, fromAddress, senderFor, sendAs, isOwn, nudges, arriving, uploading, tooLarge, notShared, encrypting, unencryptable, body, subject, goToRecipients, pickFiles } = scope
  const waived = useRef(new Set<Concern['about']>())
  const [addressError, setAddressError] = useState('')

  useEffect(() => void setAddressError(''), [draft.to, draft.cc, draft.bcc])
  useEffect(() => void setAsking(null), [draft.to, draft.cc, draft.bcc, draft.text, draft.subject, draft.attachments])
  useEffect(() => void waived.current.delete('size'), [draft.attachments])

  const [contacts, setContacts] = useState<Contact[]>([])
  useEffect(() => void (nudges && loadContacts().then(setContacts)), [nudges])

  const noReply = useMemo(() => [...new Set(addressedTo(draft).filter(isRobot))], [draft.to, draft.cc, draft.bcc])

  const refused = sendingAccount?.sendRefused && (!draft.from || draft.from.toLowerCase() === sendingAccount.email) ? sendingAccount : undefined

  function addressed() {
    const entries = RECIPIENT_FIELDS.flatMap((field) => entriesIn(draft[field]))
    const wrong = notAddresses(entries)
    if (!entries.length) {
      setAddressError(t('Add at least one recipient.'))
      goToRecipients('to')
    } else if (wrong) {
      setAddressError(wrong)
      goToRecipients(RECIPIENT_FIELDS.find((field) => notAddresses(entriesIn(draft[field])))!)
    } else if (encrypting && unencryptable) setAddressError(t('It can’t be encrypted. {problem}', { problem: unencryptable.problem }))
    else return true
    return false
  }

  function concerns(): Concern[] {
    const when = (about: Concern['about'], applies: unknown): Concern[] => (applies ? [{ about }] : [])
    const attached = filesOf(draft.attachments).length > 0 || arriving.length > 0
    return [
      ...when('refused', refused),
      ...when('noreply', noReply.length),
      ...(nudges ? nudgesFor(draft, { from: fromAddress, isOwn, contacts }) : []).map((nudge) => ({ about: nudge.about, nudge })),
      ...when('size', tooLarge && !uploading.length),
      ...when('attachment', !attached && mentionsAttachment(draft.text, signature)),
      ...when('documents', notShared.length),
      ...when('subject', !draft.subject.trim()),
    ].filter(({ about }) => !waived.current.has(about))
  }

  function asksFirst(then: Omit<Asking, 'concerns'>) {
    if (!addressed()) return true
    const asked = concerns()
    if (asked.length) setAsking({ ...then, concerns: asked })
    return asked.length > 0
  }

  function waive(asked: Concern[]) {
    for (const { about } of asked) waived.current.add(about)
    setAsking(null)
  }

  function answered(change: () => void) {
    setAsking(null)
    change()
    body.current?.focus()
  }

  const answer = (change: (d: Draft) => Draft) => answered(() => setDraft(change))

  const removeNoReply = () => answer((d) => ({ ...d, ...eachLine(d, (line) => lineWithout(line, noReply)) }))

  function removeLargest() {
    const largest = largestFile(draft)
    if (largest) answer((d) => withoutFile(d, largest))
  }

  function fixFor(nudge: Nudge) {
    if (nudge.about === 'from') {
      const sender = senderFor(nudge.usual)
      return sender && (() => answered(() => sendAs(sender)))
    }
    const lines = fixed(draft, nudge)
    return lines && (() => answer((d) => ({ ...d, ...lines })))
  }

  const fixOn = (key: string, asked: Concern[]) => asked.map(({ nudge }) => nudge && nudgeKey(nudge) === key.toUpperCase() && fixFor(nudge)).find(Boolean)

  function backTo(where: 'body' | 'subject' | 'files') {
    setAsking(null)
    const field = where === 'subject' ? subject : body
    field.current?.focus()
    if (where === 'files') pickFiles()
  }

  return { addressError, asksFirst, waive, noReply, refused, removeNoReply, removeLargest, fixFor, fixOn, backTo }
}

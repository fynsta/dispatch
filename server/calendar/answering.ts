import { inviteKey, saveAnswer } from './answers.ts'
import * as calendars from './calendars.ts'
import { draftOf } from './requested.ts'
import { counterTo, declineCounterTo, imip, inviteText, replyTo } from './invite.ts'
import { keyOf } from './proposals.ts'
import * as reading from './reading.ts'
import * as sources from './sources.ts'
import * as writing from './writing.ts'
import { addressedAs } from '../mail/identities.ts'
import { inviteOf, meetingOfMail } from '../mail/invitations.ts'
import { readMessage } from '../mail/reading.ts'
import * as smtp from '../mail/send.ts'
import * as log from '../log.ts'
import { refusal } from '../refusal.ts'
import { isOn } from '../settings.ts'
import { t } from '../text/words.ts'
import type { MailAccount } from '../mail/imap.ts'
import type { ParsedMail } from 'mailparser'
import type { Person } from '../api/mail.js'
import type { Rsvp } from '../api/calendar.js'

type At = { folder: string; uid: number | string }

const noInvitation = () => refusal(400, t('There is no invitation to answer here.'))

const answered = (answer: Rsvp, unsaved: Error | null | undefined) => (unsaved ? { answer, warning: t('Answered, but the answer could not be saved to Sent ({error}).', { error: unsaved.message }) } : { answer })

export async function answerInvitation(account: MailAccount, { folder, uid }: At, answer: Rsvp, { tell = true } = {}): Promise<{ answer: Rsvp; calendar?: boolean; warning?: string }> {
  const parsed = await readMessage(account, folder, uid)
  const ics = inviteText(parsed.attachments)
  const invite = await meetingOfMail(account, parsed)
  const organizer = invite?.organizer
  if (!invite || !organizer?.address || invite.cancelled) throw noInvitation()
  if (invite.answer === answer) return { answer }
  const inCalendar = isOn('calendar') && (invite.event ?? calendars.invitedOccurrence(account.id, invite.uid, invite.occurrence ?? null))
  if (inCalendar) {
    await writing.respond(inCalendar, answer, { tell, which: invite.occurrence ? 'one' : 'all' })
    saveAnswer(inviteKey(account.id, invite.uid), { answer, calendar: answer })
    log.info('rsvp: answered in the calendar', { account: account.id, answer })
    return { answer, calendar: true }
  }
  // An Outlook mail inviting to a meeting without an iCalendar attachment can only be answered in the calendar.
  if (!ics) throw noInvitation()
  const me = tell ? await addressedAs(account, invite.attendees) : null
  const unsaved = me ? await mailAbout(account, parsed, { from: me, to: organizer, summary: invite.summary, method: 'REPLY', ics: replyTo(ics, me, answer) }) : null
  saveAnswer(inviteKey(account.id, invite.uid), { answer, calendar: reading.answerOf(account.id, invite.uid) })
  log.info('rsvp: answered', { account: account.id, answer })
  return answered(answer, unsaved)
}

export async function proposeTime(account: MailAccount, { folder, uid }: At, proposed: { start: string; end: string }, comment: string): Promise<{ answer: Rsvp; warning?: string }> {
  const parsed = await readMessage(account, folder, uid)
  const ics = inviteText(parsed.attachments)
  const invite = ics ? inviteOf(account, parsed) : null
  if (!ics || invite?.method !== 'REQUEST' || !invite.organizer?.address || invite.cancelled) throw noInvitation()
  const inCalendar = isOn('calendar') && calendars.invitedOccurrence(account.id, invite.uid)
  if (inCalendar && sources.kindOfSource(account.id) === 'microsoft') {
    const answer: Rsvp = invite.answer === 'declined' ? 'declined' : 'tentative'
    await writing.respond(inCalendar, answer, { proposal: { ...proposed, comment } })
    saveAnswer(inviteKey(account.id, invite.uid), { answer, calendar: answer, proposed })
    log.info('rsvp: proposed a new time in the calendar', { account: account.id })
    return { answer }
  }
  const answer = invite.answer ?? 'tentative'
  if (inCalendar && !invite.answer) await writing.respond(inCalendar, answer)
  const me = await addressedAs(account, invite.attendees)
  const at = new Date(proposed.start).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
  const unsaved = await mailAbout(account, parsed, {
    from: me,
    to: invite.organizer,
    summary: invite.summary,
    method: 'COUNTER',
    ics: counterTo(ics, me, answer, { ...proposed, comment }),
    said: [`Proposed: ${at}`, comment].join('\n\n'),
  })
  saveAnswer(inviteKey(account.id, invite.uid), { answer, calendar: reading.answerOf(account.id, invite.uid), proposed })
  log.info('rsvp: proposed a new time', { account: account.id })
  return answered(answer, unsaved)
}

export async function answerProposal(account: MailAccount, { folder, uid }: At, move: boolean) {
  const parsed = await readMessage(account, folder, uid)
  const ics = inviteText(parsed.attachments)
  const proposal = ics ? inviteOf(account, parsed) : null
  if (!ics || proposal?.method !== 'COUNTER' || !proposal.proposer) throw refusal(400, t('There is no proposal to answer here.'))
  const key = keyOf(account.id, proposal)
  if (move) {
    if (!proposal.event) throw refusal(400, t('The meeting is not in your calendar.'))
    await writing.change(proposal.event, draftOf({ start: proposal.start, end: proposal.end }), { which: proposal.occurrence ? 'one' : 'all' })
    saveAnswer(key, { moved: proposal.was ?? null })
  } else {
    const me = await addressedAs(account, proposal.organizer ? [proposal.organizer] : [])
    await mailAbout(account, parsed, { from: me, to: proposal.proposer, summary: proposal.summary, method: 'DECLINECOUNTER', ics: declineCounterTo(ics, proposal.proposer, proposal.was) })
    saveAnswer(key, 'kept')
  }
  log.info('proposal: answered', { account: account.id, move })
  return move ? 'moved' : 'kept'
}

async function mailAbout(account: MailAccount, parsed: ParsedMail, { from, to, summary, method, ics, said = '' }: { from: { name?: string; address: string }; to: Person; summary?: string | null; method: string; ics: string; said?: string }) {
  const { unsaved } = await smtp.send(account, {
    ...imip({ method, ics, to: [to], summary: summary || parsed.subject, name: from.name || from.address, from: from.address, said }),
    inReplyTo: parsed.messageId,
    references: [parsed.references, parsed.messageId].flat().filter((id): id is string => Boolean(id)),
  })
  return unsaved
}

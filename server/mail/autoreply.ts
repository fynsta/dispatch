import { gmail, graph } from '../accounts/apis.ts'
import { fromGraph, toGraph } from '../accounts/graph.ts'
import { addDays, DAY_MS, dayKey, dayOf, isDay } from '../text/dates.ts'
import { htmlToMarkdown, htmlToText } from '../text/html.ts'
import * as log from '../log.ts'
import { t } from '../text/words.ts'
import { accountName } from '../accounts/names.ts'
import { markdownToHtml } from './markdown.ts'
import { capabilities, setSieveVacation, sieveVacation, type ReplyCan } from './mailbox.ts'
import type { Audience, AutoReply, AutoReplyState } from '../api/mail.js'
import type { Account } from '../accounts/accounts.ts'

/*
 * The account's auto-reply, kept with its mail on the host: in Gmail's settings, in Outlook's (via Microsoft Graph), or
 * in Dispatch's Sieve script (mailbox.ts). It is { enabled, subject, text, start, end, audience }: `text` is Markdown,
 * as the composer writes it; `start` and `end` are days (YYYY-MM-DD) or null, active from the start of the first day to
 * the end of the last; `audience` is 'all', 'contacts' or 'organisation' (the account's own domain).
 */

/** The account's auto-reply from its host plus the host's capabilities ({ ...capabilities.autoReply, value }), or null. */
export async function autoReply(account: Account): Promise<AutoReplyState> {
  const can = (await capabilities(account)).autoReply
  if (!can) return null
  const value = await { google: gmailVacation, microsoft: graphReplies, sieve: sieveVacation }[can.where](account)
  return { ...can, value }
}

/** Sets the account's auto-reply and returns it as the host now has it. */
export async function setAutoReply(account: Account, value: Partial<AutoReply> | null | undefined) {
  const can = (await capabilities(account)).autoReply
  if (!can) throw new Error(t('{account}’s host has no auto-reply Dispatch can set; its website may have one.', { account: accountName(account) }))
  const reply = cleanReply(value, can)
  await { google: setGmailVacation, microsoft: setGraphReplies, sieve: setSieveVacation }[can.where](account, reply)
  log.info('mailbox: set the auto-reply', { account: account.id, where: can.where, enabled: reply.enabled })
  return autoReply(account)
}

function cleanReply(value: Partial<AutoReply> | null | undefined, can: ReplyCan): AutoReply {
  const day = (d: unknown) => (isDay(d) ? d : null)
  const reply = {
    enabled: Boolean(value?.enabled),
    subject: String(value?.subject ?? '').trim(),
    text: String(value?.text ?? ''),
    start: can.schedule ? day(value?.start) : null,
    end: can.schedule ? day(value?.end) : null,
    audience: value?.audience && can.audiences.includes(value.audience) ? value.audience : ('all' as Audience),
  }
  if (reply.enabled && !reply.text.trim()) throw new Error(t('Write what the auto-reply says.'))
  if (reply.start && reply.end && reply.end < reply.start) throw new Error(t('The auto-reply ends before it starts.'))
  return reply
}

/** The start of the day after a day, here, in ms: when an auto-reply set to end on `day` stops. */
const endOf = (day: string) => addDays(dayOf(day), 1).getTime()
/** The day an auto-reply bound falls on here. */
const dayAt = (time: number) => dayKey(new Date(time))

async function gmailVacation(account: Account): Promise<AutoReply> {
  const v = await gmail(account, 'settings/vacation')
  return {
    enabled: Boolean(v.enableAutoReply),
    subject: v.responseSubject ?? '',
    text: v.responseBodyPlainText || htmlToMarkdown(v.responseBodyHtml ?? ''),
    start: v.startTime ? dayAt(Number(v.startTime)) : null,
    end: v.endTime ? dayAt(Number(v.endTime) - 1) : null,
    audience: v.restrictToDomain ? 'organisation' : v.restrictToContacts ? 'contacts' : 'all',
  }
}

async function setGmailVacation(account: Account, reply: AutoReply) {
  const html = markdownToHtml(reply.text)
  await gmail(account, 'settings/vacation', {
    method: 'PUT',
    settings: true,
    body: {
      enableAutoReply: reply.enabled,
      responseSubject: reply.subject,
      responseBodyHtml: html,
      responseBodyPlainText: htmlToText(html),
      restrictToContacts: reply.audience === 'contacts',
      restrictToDomain: reply.audience === 'organisation',
      ...(reply.start && { startTime: String(dayOf(reply.start).getTime()) }),
      ...(reply.end && { endTime: String(endOf(reply.end)) }),
    },
  })
}

const GRAPH_AUDIENCE: Record<Audience, string> = { all: 'all', contacts: 'contactsOnly', organisation: 'none' }

async function graphReplies(account: Account): Promise<AutoReply> {
  const r = await graph(account, 'me/mailboxSettings/automaticRepliesSetting')
  // Outlook gives the times in UTC as they were set here, or in the mailbox's own zone as Outlook set them.
  const time = (t: { dateTime?: string; timeZone?: string } | undefined) => (!t?.dateTime ? null : t.timeZone === 'UTC' ? Date.parse(fromGraph(t)!) : new Date(t.dateTime.replace(/\.\d+$/, '')).getTime())
  const scheduled = r.status?.toLowerCase() === 'scheduled'
  const start = scheduled ? time(r.scheduledStartDateTime) : null
  const end = scheduled ? time(r.scheduledEndDateTime) : null
  return {
    enabled: r.status?.toLowerCase() !== 'disabled',
    subject: '',
    text: htmlToMarkdown(r.externalReplyMessage || r.internalReplyMessage || ''),
    start: start ? dayAt(start) : null,
    end: end ? dayAt(end - 1) : null,
    audience: (Object.keys(GRAPH_AUDIENCE) as Audience[]).find((k) => GRAPH_AUDIENCE[k] === r.externalAudience) ?? 'all',
  }
}

async function setGraphReplies(account: Account, reply: AutoReply) {
  const html = markdownToHtml(reply.text)
  // Outlook schedules a reply between two times, never with only one bound: an open end is set a year ahead.
  const scheduled = reply.enabled && (reply.start || reply.end)
  const start = reply.start ? dayOf(reply.start).getTime() : Date.now()
  const end = reply.end ? endOf(reply.end) : start + 365 * DAY_MS
  await graph(account, 'me/mailboxSettings', {
    method: 'PATCH',
    body: {
      automaticRepliesSetting: {
        status: !reply.enabled ? 'disabled' : scheduled ? 'scheduled' : 'alwaysEnabled',
        externalAudience: GRAPH_AUDIENCE[reply.audience],
        internalReplyMessage: html,
        externalReplyMessage: html,
        ...(scheduled && { scheduledStartDateTime: toGraph(start), scheduledEndDateTime: toGraph(end) }),
      },
    },
  })
}

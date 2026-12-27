import { findAccount } from '../accounts/accounts.ts'
import * as calendars from '../calendar/calendars.ts'
import * as reading from '../calendar/reading.ts'
import { CalendarMail } from './invitations.ts'
import * as mailMessages from './messages.ts'
import { firstFound } from './searching.ts'
import type { Item } from '../api/mail.ts'

export async function cancellationOf(eventId: string): Promise<Item | null> {
  const event = reading.event(eventId)
  const organizer = event?.cancelled && event.organizer?.address
  const account = organizer && findAccount(calendars.accountIdOf(event.calendar))
  if (!account) return null
  const found = await firstFound([account], `in:inbox from:${organizer} "${event.summary.replace(/"/g, '')}"`, async (account, m) => {
    const parsed = await mailMessages.message(account, m.folder, m.uid).catch(() => null)
    return parsed && (await new CalendarMail(account, parsed).meeting())?.event === eventId
  })
  return found && { accountId: found.account.id, folder: found.m.folder, uid: found.m.uid, messageId: found.m.messageId ?? null }
}

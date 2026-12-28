// What a linked Mac hands its Dispatch server (server/link.ts → server/routes/link.ts). The window never calls these, so
// they stay out of api/routes.ts, and the stored types they carry come from the modules that store them.
import * as v from 'valibot'
import { nothing, unchecked, type Contracts } from './contract.ts'
import { BookingHanded, BookingLink, BookingLinkFields, FreeTimes, FreeTimesAsked, Woken } from './link.ts'
import { Muted } from './mail.ts'
import type { Account } from '../accounts/accounts.ts'
import type { OauthClients } from '../accounts/oauth.ts'
import type { CalendarChoices } from '../calendar/choices.ts'
import type { Item, Job } from '../mail/schedule.ts'
import type { Rule } from '../mail/rules.ts'

const StoredJob = unchecked<Job>()

export const routes = {
  'GET /api/link': { answer: v.object({ dispatch: v.literal(true), accounts: v.number(), jobs: v.number() }) },
  // An account as accounts.json stores it, with `secret` for every account except a shared mailbox, which opens through
  // the account in `via`.
  'PUT /api/link/accounts/:id': { body: v.object({ account: unchecked<Account>(), secret: v.optional(v.string()) }), answer: nothing },
  'DELETE /api/link/accounts/:id': { answer: nothing },
  'PUT /api/link/oauth': { body: v.object({ clients: unchecked<OauthClients>() }), answer: nothing },
  'PUT /api/link/muted': { body: v.object({ muted: v.array(Muted) }), answer: nothing },
  // Dispatch's own filters, by account.
  'PUT /api/link/rules': { body: v.object({ rules: v.record(v.string(), v.array(unchecked<Rule>())) }), answer: nothing },
  'GET /api/link/jobs': { answer: v.array(StoredJob) },
  // `taken`: how many jobs were new and runnable.
  'POST /api/link/jobs': { body: v.object({ jobs: v.array(StoredJob) }), answer: v.object({ taken: v.number() }) },
  // Returns a job to the Mac, and the same one if asked again within two days; 404 when it is gone or being sent.
  'DELETE /api/link/jobs/:id': { answer: v.object({ job: StoredJob }) },
  // Mail the server woke from snoozing in the last two weeks.
  'GET /api/link/woken': { answer: v.array(Woken) },
  'PUT /api/link/calendars': { body: v.object({ choices: unchecked<CalendarChoices>() }), answer: nothing },
  'PUT /api/link/booking': { body: BookingHanded, answer: nothing },
  'GET /api/link/booking/links': { answer: v.array(BookingLink) },
  'POST /api/link/booking/links': { body: BookingLinkFields, answer: BookingLink },
  'DELETE /api/link/booking/links/:id': { answer: nothing },
  // `untold`: guests whose invitation bounced and who aren't mailed again; `gone`: whether the event was already gone.
  'POST /api/link/booking/cancel/:token': { body: v.object({ untold: v.optional(v.array(v.string())) }), answer: v.object({ gone: v.boolean() }) },
  'GET /api/link/booking/free': { query: FreeTimesAsked, answer: FreeTimes },
  // Messages that left a snoozed folder on the Mac.
  'POST /api/link/forget': { body: v.object({ accountId: v.string(), folder: v.string(), items: v.array(unchecked<Item>()) }), answer: nothing },
} satisfies Contracts

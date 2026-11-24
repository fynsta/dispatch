// What a linked Mac hands its Dispatch server (server/link.ts → server/routes/link.ts). The window never calls these, so
// they stay out of api/routes.d.ts, and the stored types they carry can come from the modules that store them.
import type { BookingHanded, BookingLink, BookingLinkFields, FreeTimes, Routes as Linking, Woken } from './link.js'
import type { Filter } from './mail.js'
import type { App as AppOf } from './routes.js'
import type { Account } from '../accounts/accounts.ts'
import type { OauthClients } from '../accounts/oauth.ts'
import type { CalendarChoices } from '../calendar/choices.ts'
import type { Entry } from '../mail/mute.ts'
import type { Item, Job } from '../mail/schedule.ts'

export type Routes = {
  'GET /api/link': { answer: { dispatch: true; accounts: number; jobs: number } }
  // An account as accounts.json stores it, with `secret` for every account except a shared mailbox, which opens through
  // the account in `via`.
  'PUT /api/link/accounts/:id': { body: { account: Account; secret?: string }; answer: {} }
  'DELETE /api/link/accounts/:id': { answer: {} }
  'PUT /api/link/oauth': { body: { clients: OauthClients }; answer: {} }
  'PUT /api/link/muted': { body: { muted: Entry[] }; answer: {} }
  // Dispatch's own filters, by account.
  'PUT /api/link/rules': { body: { rules: Record<string, Filter[]> }; answer: {} }
  'GET /api/link/jobs': { answer: Job[] }
  // `taken`: how many jobs were new and runnable.
  'POST /api/link/jobs': { body: { jobs: Job[] }; answer: { taken: number } }
  // Returns a job to the Mac; 404 when it is gone or being sent.
  'DELETE /api/link/jobs/:id': { answer: { job: Job } }
  // Mail the server woke from snoozing in the last two weeks.
  'GET /api/link/woken': { answer: Woken[] }
  'PUT /api/link/calendars': { body: { choices: CalendarChoices }; answer: {} }
  'PUT /api/link/booking': { body: BookingHanded; answer: {} }
  'GET /api/link/booking/links': { answer: BookingLink[] }
  'POST /api/link/booking/links': { body: BookingLinkFields; answer: BookingLink }
  'DELETE /api/link/booking/links/:id': { answer: {} }
  // `untold`: guests whose invitation bounced and who aren't mailed again; `gone`: whether the event was already gone.
  'POST /api/link/booking/cancel/:token': { body: { untold?: string[] }; answer: { gone: boolean } }
  'GET /api/link/booking/free': { query: { length: string; calendar?: string }; answer: FreeTimes }
  // Messages that left a snoozed folder on the Mac.
  'POST /api/link/forget': { body: { accountId: string; folder: string; items: Item[] }; answer: {} }
}
/** routes/link.ts serves both the window's linking routes and these. */
export type App = AppOf<Linking & Routes>

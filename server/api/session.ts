// The window's own routes (server/authorizing.ts, server/index.ts): signing a browser in, the session cookie and the event stream.
import * as v from 'valibot'
import { elsewhere, nothing, type Contracts } from './contract.ts'

/** A browser signed in to the server's page. */
export const SignedInBrowser = v.object({
  id: v.string(),
  /** What it said it is, as 'Chrome'; null where it didn't say. */
  browser: v.nullable(v.string()),
  /** What it said it runs on, as 'macOS'; null where it didn't say. */
  system: v.nullable(v.string()),
  since: v.string(),
  /** When it last asked for something, to the hour. */
  used: v.string(),
  /** Whether it is the browser asking. */
  here: v.boolean(),
})
export type SignedInBrowser = v.InferOutput<typeof SignedInBrowser>

export const routes = {
  // Signs a browser in with the server's token: sets the cookie that keeps it signed in until it signs out or goes thirty days unused.
  'POST /api/sign-in': { body: v.object({ token: v.string() }), answer: nothing },
  // Signs the browser asking out.
  'POST /api/sign-out': { answer: nothing },
  'GET /api/browsers': { answer: v.object({ browsers: v.array(SignedInBrowser) }) },
  // Signs another browser out.
  'DELETE /api/browsers/:id': { answer: nothing },
  // Sets the cookie that replaces the token for URLs the app's page fetches by itself.
  'POST /api/session': { answer: nothing },
  // The server's events (server/events.ts) as they happen; `window` identifies a draft window, `main` a main window
  // and `page` one load of either, which every request names as `x-dispatch-page`.
  'GET /api/events': { query: v.object({ page: v.optional(v.string()), window: v.optional(v.string()), main: v.optional(v.string()) }), answer: elsewhere },
} satisfies Contracts

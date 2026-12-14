// The window's own routes (server/index.ts): the session cookie and the event stream.
import * as v from 'valibot'
import { elsewhere, nothing, type Contracts } from './contract.ts'

export const routes = {
  // Sets the cookie that replaces the token for URLs the page fetches by itself.
  'POST /api/session': { answer: nothing },
  // The server's events (server/events.ts) as they happen; `window` identifies a draft window, `main` a main window.
  'GET /api/events': { query: v.object({ window: v.optional(v.string()), main: v.optional(v.string()) }), answer: elsewhere },
} satisfies Contracts

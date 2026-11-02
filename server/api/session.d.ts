// The window's own routes (server/index.ts): the session cookie and the event stream.
import type { App as AppOf, Elsewhere } from './routes.js'

export type Routes = {
  // Sets the cookie that replaces the token for URLs the page fetches by itself.
  'POST /api/session': { answer: {} }
  // The server's events (server/events.d.ts) as they happen; `window` identifies a draft window, `main` a main window.
  'GET /api/events': { query: { window?: string; main?: string }; answer: Elsewhere }
}
export type App = AppOf<Routes>

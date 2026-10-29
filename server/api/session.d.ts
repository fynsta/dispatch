// The window's own routes (server/index.js): the cookie its addresses go with, and the events it hears.
import type { App as AppOf, Elsewhere } from './routes.js'

export type Routes = {
  // Sets the cookie that stands in for the token in addresses the page fetches by itself.
  'POST /api/session': { answer: {} }
  // The server's events (server/events.d.ts), as they happen; `window` for a draft's window, `main` for a main window.
  'GET /api/events': { query: { window?: string; main?: string }; answer: Elsewhere }
}
export type App = AppOf<Routes>

// Extensions' routes (server/routes/extensions.ts): listing them, their scripts and what each keeps.
import type { App as AppOf, Elsewhere } from './routes.js'

/** An extension found in Dispatch's extensions/ (`bundled`) or the data folder's; `on` once turned on in Settings → Extensions. */
export type Extension = { id: string; name: string; description: string; version: string; bundled: boolean; on: boolean }

export type Routes = {
  'GET /api/extensions': { answer: Extension[] }
  // An extension's main.js, only while it is on.
  'GET /api/extensions/:id/main.js': { answer: Elsewhere }
  'GET /api/extensions/:id/data': { answer: { data: unknown } }
  'PUT /api/extensions/:id/data': { body: { data: unknown }; answer: {} }
}
export type App = AppOf<Routes>

// Extensions' routes (server/routes/extensions.ts): listing them, their scripts and what each keeps.
import * as v from 'valibot'
import { elsewhere, nothing, type Contracts } from './contract.ts'

/** An extension found in Dispatch's extensions/ (`bundled`) or the data folder's; `on` once turned on in Settings → Extensions. */
export const Extension = v.object({ id: v.string(), name: v.string(), description: v.string(), version: v.string(), bundled: v.boolean(), on: v.boolean() })
export type Extension = v.InferOutput<typeof Extension>

export const routes = {
  'GET /api/extensions': { answer: v.array(Extension) },
  // An extension's main.js, only while it is on.
  'GET /api/extensions/:id/main.js': { answer: elsewhere },
  'GET /api/extensions/:id/data': { answer: v.object({ data: v.unknown() }) },
  'PUT /api/extensions/:id/data': { body: v.object({ data: v.optional(v.unknown()) }), answer: nothing },
} satisfies Contracts

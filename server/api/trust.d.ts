// Trust's routes (server/routes/trust.js): links, lookalikes, certificates and keys.
import type { App as AppOf } from './routes.js'

/**
 * What S/MIME or PGP says of a message: who signed it, and whether the signature holds, and whether it was encrypted and
 * could be opened; `problem` says what is wrong, in a sentence.
 */
export type Security = {
  signed?: { address: string | null; name: string | null; ok: boolean; problem?: string }
  encrypted?: { ok: boolean; problem?: string }
}

export type Routes = {}
export type App = AppOf<Routes>

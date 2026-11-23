import { call } from '../api'
import type { Summary, View } from '../../../server/api/mail.js'

/** Every message of a view or search, loaded or not, as ⌘A picks them. */
export const everything = async (view: View): Promise<Summary[]> => (await call('GET /api/every', view)).messages

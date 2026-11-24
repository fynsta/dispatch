import { call } from '../api'
import type { Summary, View } from '../../../server/api/mail.js'

export const everything = async (view: View): Promise<Summary[]> => (await call('GET /api/every', view)).messages

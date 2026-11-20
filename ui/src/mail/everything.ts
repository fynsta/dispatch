import { call } from '../api'
import type { Cursor, Page, Summary, View } from '../../../server/api/mail.js'

/** Every message of a view or search, page by page, up to `most`. */
export async function everything(view: View, most = 5000): Promise<Summary[]> {
  const found: Summary[] = []
  let at: Cursor | null = null
  do {
    const page: Page = await call('GET /api/messages', { ...view, cursor: at ? JSON.stringify(at) : undefined })
    found.push(...page.messages)
    at = page.cursor
  } while (at && found.length < most)
  return found
}

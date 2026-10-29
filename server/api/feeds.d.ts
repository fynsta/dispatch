// Feeds' routes (server/routes/feeds.js): following, folders, OPML, icons and fetching.
import type { App as AppOf, Elsewhere } from './routes.js'

/**
 * A feed followed; `folder` is the name of the folder of feeds it is in, or null; `articles`, whether its items show the
 * whole article from their pages.
 */
export type Feed = { id: string; url: string; title: string; siteUrl: string | null; checked: string | null; error: string | null; icon: string | null; folder?: string | null; articles: boolean }
/** What following the feeds of an OPML file did. */
export type Imported = { added: number; known: number; failed: { url: string; title: string; error: string }[] }

export type Routes = {
  'GET /api/feeds': { answer: Feed[] }
  // The address of the feed, or of a page that names it.
  'POST /api/feeds': { body: { url: string }; answer: Feed }
  // `folder`: a folder's name, made if there is none, or '' for none. `{}` for a feed no longer followed.
  'PATCH /api/feeds/:id': { body: { title?: string; folder?: string; articles?: boolean }; answer: Feed | Record<string, never> }
  'DELETE /api/feeds/:id': { answer: {} }
  'POST /api/feeds/folders': { body: { name: string }; answer: { name: string } }
  // `name`: the name it has now, which may be another folder's, the two then one.
  'POST /api/feeds/folders/rename': { body: { from: string; name: string }; answer: { name: string } }
  'POST /api/feeds/folders/delete': { body: { name: string }; answer: { ok: true } }
  // Marks all the folder at `path` shows read, all feeds' unless given; `uids`: the items marked, for undoing it.
  'POST /api/feeds/read': { body: { path?: string }; answer: { uids: number[] } }
  'GET /api/feeds/opml': { answer: Elsewhere }
  // The text of another reader's OPML file.
  'POST /api/feeds/opml': { body: { text: string }; answer: Imported }
  // `v`: the version of its icon `list` gives, so that a new one is fetched anew.
  'GET /api/feeds/:id/icon': { query: { v: string }; answer: Elsewhere }
  'GET /api/feeds/items/:uid/icon': { answer: Elsewhere }
  // Every feed, or the one `id` names; `new`: how many new items show.
  'POST /api/feeds/refresh': { body: { id?: string }; answer: { new: number } }
}
export type App = AppOf<Routes>

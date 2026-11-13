// Feeds' routes (server/routes/feeds.ts): following, folders, OPML, icons and fetching.
import type { App as AppOf, Elsewhere } from './routes.js'

/** A followed feed. `folder` is the name of its feed folder, or null; `articles`: whether its items show the whole article from their pages. */
export type Feed = { id: string; url: string; title: string; siteUrl: string | null; checked: string | null; error: string | null; icon: string | null; folder?: string | null; articles: boolean }
/** The result of importing an OPML file. */
/** A feed an address offers: its own address, its title, and whether it is followed already. */
export type Offered = { url: string; title: string; following: boolean }
export type Imported ={ added: number; known: number; failed: { url: string; title: string; error: string }[] }
/** What a link leads to, as its page says of itself: `image` a picture for it and `icon` its site's, both addresses on the web. */
export type LinkPreview = { title: string; description: string | null; image: string | null; site: string; icon: string | null }

export type Routes = {
  'GET /api/feeds': { answer: Feed[] }
  // What a link in an item leads to; none for a link through a click tracker, or one inside the user's network.
  'GET /api/feeds/preview': { query: { url: string }; answer: { preview: LinkPreview | null } }
  // The URL of the feed, or of a page that links to it.
  'POST /api/feeds': { body: { url: string }; answer: Feed }
  // The feeds at the URL of a feed, of a page that links to feeds, or of a site with feeds at usual paths.
  'POST /api/feeds/find': { body: { url: string }; answer: Offered[] }
  // `url`: the feed's new address, or a page that links to it. `folder`: a folder name (created if missing), or '' for none. `{}` is returned for a feed no longer followed.
  'PATCH /api/feeds/:id': { body: { url?: string; title?: string; folder?: string; articles?: boolean }; answer: Feed | Record<string, never> }
  'DELETE /api/feeds/:id': { answer: {} }
  'POST /api/feeds/folders': { body: { name: string }; answer: { name: string } }
  // `name` is the resulting name, which may be another folder's, in which case the two merge.
  'POST /api/feeds/folders/rename': { body: { from: string; name: string }; answer: { name: string } }
  'POST /api/feeds/folders/delete': { body: { name: string }; answer: { ok: true } }
  // Marks everything the folder at `path` shows as read (all feeds if omitted); `uids` are the items marked, for undo.
  'POST /api/feeds/read': { body: { path?: string }; answer: { uids: number[] } }
  'GET /api/feeds/opml': { answer: Elsewhere }
  // The text of another reader's OPML file.
  'POST /api/feeds/opml': { body: { text: string }; answer: Imported }
  // `v` is the icon version from the list, so a new icon is fetched.
  'GET /api/feeds/:id/icon': { query: { v: string }; answer: Elsewhere }
  'GET /api/feeds/items/:uid/icon': { answer: Elsewhere }
  // Fetches every feed the feeds folder `path` shows (Refresh, Fetch now); `new` is how many new items appeared.
  'POST /api/feeds/refresh': { body: { path: string }; answer: { new: number } }
  // A feeds folder was opened: fetches its feeds not fetched a moment ago, in the background.
  'POST /api/feeds/open': { body: { path: string }; answer: {} }
}
export type App = AppOf<Routes>

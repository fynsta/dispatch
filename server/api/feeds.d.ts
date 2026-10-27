// Feeds' routes (server/routes/feeds.js): following, folders, OPML, icons and fetching.
import type { App as AppOf } from './routes.js'

/** A feed followed; `folder` is the name of the folder of feeds it is in, or null. */
export type Feed = { id: string; url: string; title: string; siteUrl: string | null; checked: string | null; error: string | null; icon: string | null; folder?: string | null }
/** What following the feeds of an OPML file did. */
export type Imported = { added: number; known: number; failed: { url: string; title: string; error: string }[] }

export type Routes = {}
export type App = AppOf<Routes>

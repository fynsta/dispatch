// Feeds' routes (server/routes/feeds.ts): following, folders, OPML, icons and fetching.
import * as v from 'valibot'
import { elsewhere, nothing, type Contracts } from './contract.ts'

/** A followed feed. `folder` is the name of its feed folder, or null; `articles`: whether its items show the whole article from their pages. */
export const Feed = v.object({ id: v.string(), url: v.string(), title: v.string(), siteUrl: v.nullable(v.string()), checked: v.nullable(v.string()), error: v.nullable(v.string()), icon: v.nullable(v.string()), folder: v.optional(v.nullable(v.string())), articles: v.boolean() })
export type Feed = v.InferOutput<typeof Feed>
/** A feed an address offers: its own address, its title, and whether it is followed already. */
export const Offered = v.object({ url: v.string(), title: v.string(), following: v.boolean() })
export type Offered = v.InferOutput<typeof Offered>
/** The result of importing an OPML file. */
export const Imported = v.object({ added: v.number(), known: v.number(), failed: v.array(v.object({ url: v.string(), title: v.string(), error: v.string() })) })
export type Imported = v.InferOutput<typeof Imported>
/** What a link leads to, as its page says of itself: `image` a picture for it and `icon` its site's, both addresses on the web. */
export const LinkPreview = v.object({ title: v.string(), description: v.nullable(v.string()), image: v.nullable(v.string()), site: v.string(), icon: v.nullable(v.string()) })
export type LinkPreview = v.InferOutput<typeof LinkPreview>

const Named = v.object({ name: v.string() })

export const routes = {
  // What a link in an item leads to; none for a link through a click tracker, or one inside the user's network.
  'GET /api/feeds/preview': { query: v.object({ url: v.string() }), answer: v.object({ preview: v.nullable(LinkPreview) }) },
  // The URL of the feed, or of a page that links to it.
  'POST /api/feeds': { body: v.object({ url: v.string() }), answer: Feed },
  // The feeds at the URL of a feed, of a page that links to feeds, or of a site with feeds at usual paths.
  'POST /api/feeds/find': { body: v.object({ url: v.string() }), answer: v.array(Offered) },
  // `url`: the feed's new address, or a page that links to it. `folder`: a folder name (created if missing), or '' for none. `{}` is returned for a feed no longer followed.
  'PATCH /api/feeds/:id': { body: v.object({ url: v.optional(v.string()), title: v.optional(v.string()), folder: v.optional(v.string()), articles: v.optional(v.boolean()) }), answer: v.union([Feed, nothing]) },
  'DELETE /api/feeds/:id': { answer: nothing },
  'POST /api/feeds/folders': { body: Named, answer: Named },
  // `name` is the resulting name, which may be another folder's, in which case the two merge.
  'POST /api/feeds/folders/rename': { body: v.object({ from: v.string(), name: v.string() }), answer: Named },
  'POST /api/feeds/folders/delete': { body: Named, answer: nothing },
  'GET /api/feeds/opml': { answer: elsewhere },
  // The text of another reader's OPML file.
  'POST /api/feeds/opml': { body: v.object({ text: v.string() }), answer: Imported },
  // `v` is the icon version from the list, so a new icon is fetched.
  'GET /api/feeds/:id/icon': { query: v.object({ v: v.string() }), answer: elsewhere },
  'GET /api/feeds/items/:uid/icon': { answer: elsewhere },
  // A feeds folder was opened: fetches its feeds not fetched a moment ago, in the background.
  'POST /api/feeds/open': { body: v.object({ path: v.string() }), answer: nothing },
} satisfies Contracts

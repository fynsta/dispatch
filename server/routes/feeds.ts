import * as feeds from '../feeds/feeds.ts'
import { FEEDS } from '../mail/sources.ts'
import { inert, misfit, type Context } from './shared.ts'
import type { App } from '../api/feeds.js'
import type { Res } from '../api/routes.js'

/** Routes for feeds: following, folders, OPML, icons and fetching. */
export function feedsRoutes(app: App, { broadcast }: Context) {
  // What the windows read again: the sidebar's feeds and folders, or the lists and counts of items. A feed in another folder or a folder's new name changes both, the counts by folder.
  const tellFolders = () => broadcast({ type: 'folders', accountId: FEEDS })
  const tellItems = () => broadcast({ type: 'mail', accountId: FEEDS })
  const tellBoth = () => (tellFolders(), tellItems())

  // The followed feeds (feeds.ts), and following a new one by the feed's address or a page that links to it.
  app.get('/api/feeds', (req, res) => res.json(feeds.list()))

  app.post('/api/feeds', async (req, res) => {
    const feed = await feeds.subscribe(req.body.url)
    tellBoth()
    res.json(feed)
  })
  app.post('/api/feeds/find', async (req, res) => res.json(await feeds.discover(req.body.url)))

  // Changes a feed: `url` follows it at another address, `title` renames it, `folder` moves it (a name, or '' for none), `articles` sets whether its items show whole articles.
  app.patch('/api/feeds/:id', async (req, res) => {
    if (req.body.url !== undefined) await feeds.changeAddress(req.params.id, req.body.url)
    if (req.body.title !== undefined) feeds.rename(req.params.id, req.body.title)
    if (req.body.folder !== undefined) feeds.moveToFolder(req.params.id, req.body.folder)
    if ('articles' in req.body) feeds.setArticles(req.params.id, Boolean(req.body.articles))
    if (req.body.folder !== undefined || req.body.url !== undefined) tellBoth()
    else tellFolders()
    res.json(feeds.list().find((feed) => feed.id === req.params.id) ?? {})
  })

  // Feed folders, created, renamed and deleted by name from the sidebar; deleting one leaves its feeds in no folder.
  app.post('/api/feeds/folders', (req, res) => {
    const name = feeds.addFolder(req.body.name)
    tellFolders()
    res.json({ name })
  })
  app.post('/api/feeds/folders/rename', (req, res) => {
    const name = feeds.renameFolder(String(req.body.from ?? ''), req.body.name)
    tellBoth()
    res.json({ name })
  })
  app.post('/api/feeds/folders/delete', (req, res) => {
    feeds.deleteFolder(String(req.body.name ?? ''))
    tellBoth()
    res.json({ ok: true })
  })

  // Marks everything a feed folder shows as read; returns the items so it can be undone.
  app.post('/api/feeds/read', (req, res) => {
    const uids = feeds.markRead(String(req.body.path ?? 'INBOX'))
    tellItems()
    res.json({ uids })
  })

  app.delete('/api/feeds/:id', (req, res) => {
    feeds.unsubscribe(req.params.id)
    tellBoth()
    res.json({})
  })

  // Exports the feeds as OPML for another reader, and imports another reader's OPML given as { text }.
  app.get('/api/feeds/opml', (req, res) => {
    res.attachment('Dispatch feeds.opml').type('text/x-opml').send(feeds.exportOpml())
  })

  app.post('/api/feeds/opml', async (req, res) => {
    const result = await feeds.importOpml(String(req.body.text ?? ''))
    if (result.added) tellBoth()
    res.json(result)
  })

  /** Sends a feed site's icon, a type that feeds.ts has validated, hardened (`inert`) so it can't be read as anything else. */
  const sendIcon = (res: Res<unknown>, icon: { type: string | null; data: Buffer } | null | undefined) => {
    if (!icon) return res.status(404).end()
    inert(res).set('cache-control', 'private, max-age=86400').type(icon.type).send(icon.data)
  }
  app.get('/api/feeds/:id/icon', (req, res) => sendIcon(res, feeds.icon(req.params.id)))

  app.get('/api/feeds/items/:uid/icon', async (req, res) => {
    sendIcon(res, await feeds.pageIcon(req.params.uid))
  })

  // Fetches every feed now, or just one (Refresh).
  app.post('/api/feeds/refresh', async (req, res) => {
    if (req.body.id != null && typeof req.body.id !== 'string') throw misfit()
    const ids = req.body.id ? [req.body.id] : feeds.list().map((feed) => feed.id)
    const { shown, edited } = await feeds.refreshEach(ids)
    if (shown || edited) tellItems()
    res.json({ new: shown })
  })
}

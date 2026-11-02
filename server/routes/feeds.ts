import * as feeds from '../feeds/feeds.ts'
import { FEEDS } from '../mail/sources.ts'
import { inert, misfit } from './shared.ts'

/** Routes for feeds: following, folders, OPML, icons and fetching. */
export function feedsRoutes(app: import('../api/feeds.js').App, { broadcast }: import('./shared.ts').Context) {
  // The followed feeds (feeds.ts), and following a new one by the feed's address or a page that links to it.
  app.get('/api/feeds', (req, res) => res.json(feeds.list()))

  app.post('/api/feeds', async (req, res) => {
    const feed = await feeds.subscribe(req.body.url)
    broadcast({ type: 'mail', accountId: FEEDS })
    res.json(feed)
  })

  // Changes a feed: `title` renames it, `folder` moves it (a name, or '' for none), `articles` sets whether its items show whole articles.
  app.patch('/api/feeds/:id', (req, res) => {
    if (req.body.title !== undefined) feeds.rename(req.params.id, req.body.title)
    if (req.body.folder !== undefined) feeds.moveToFolder(req.params.id, req.body.folder)
    if ('articles' in req.body) feeds.setArticles(req.params.id, Boolean(req.body.articles))
    res.json(feeds.list().find((feed) => feed.id === req.params.id) ?? {})
  })

  // Feed folders, created, renamed and deleted by name from the sidebar; deleting one leaves its feeds in no folder.
  app.post('/api/feeds/folders', (req, res) => res.json({ name: feeds.addFolder(req.body.name) }))
  app.post('/api/feeds/folders/rename', (req, res) => res.json({ name: feeds.renameFolder(String(req.body.from ?? ''), req.body.name) }))
  app.post('/api/feeds/folders/delete', (req, res) => {
    feeds.deleteFolder(String(req.body.name ?? ''))
    res.json({ ok: true })
  })

  // Marks everything a feed folder shows as read; returns the items so it can be undone.
  app.post('/api/feeds/read', (req, res) => res.json({ uids: feeds.markRead(String(req.body.path ?? 'INBOX')) }))

  app.delete('/api/feeds/:id', (req, res) => {
    feeds.unsubscribe(req.params.id)
    res.json({})
  })

  // Exports the feeds as OPML for another reader, and imports another reader's OPML given as { text }.
  app.get('/api/feeds/opml', (req, res) => {
    res.attachment('Dispatch feeds.opml').type('text/x-opml').send(feeds.exportOpml())
  })

  app.post('/api/feeds/opml', async (req, res) => {
    const result = await feeds.importOpml(String(req.body.text ?? ''))
    if (result.added) broadcast({ type: 'mail', accountId: FEEDS })
    res.json(result)
  })

  /** Sends a feed site's icon, a type that feeds.ts has validated, hardened (`inert`) so it can't be read as anything else. */
  const sendIcon = (res: import('../api/routes.js').Res<unknown>, icon: { type: string | null; data: Buffer } | null | undefined) => {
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
    let shown = 0
    for (const id of ids) shown += await feeds.refresh(id)
    res.json({ new: shown })
  })
}

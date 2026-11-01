import * as feeds from '../feeds/feeds.ts'
import { FEEDS } from '../mail/sources.ts'
import { inert, misfit } from './shared.ts'

/**
 * Feeds: following, folders, OPML, icons and fetching.
 */
export function feedsRoutes(app: import('../api/feeds.js').App, { broadcast }: import('./shared.ts').Context) {
  // The feeds followed (see feeds.ts), and following one by the address of the feed or of a page that names it.
  app.get('/api/feeds', (req, res) => res.json(feeds.list()))

  app.post('/api/feeds', async (req, res) => {
    const feed = await feeds.subscribe(req.body.url)
    broadcast({ type: 'mail', accountId: FEEDS })
    res.json(feed)
  })

  // A new name, `title`, or another folder, `folder`: a name, or '' for none; `articles`, whether its items show whole articles.
  app.patch('/api/feeds/:id', (req, res) => {
    if (req.body.title !== undefined) feeds.rename(req.params.id, req.body.title)
    if (req.body.folder !== undefined) feeds.moveToFolder(req.params.id, req.body.folder)
    if ('articles' in req.body) feeds.setArticles(req.params.id, Boolean(req.body.articles))
    res.json(feeds.list().find((f) => f.id === req.params.id) ?? {})
  })

  // The folders of feeds, made, renamed and deleted from the sidebar by name; deleting one leaves its feeds in none.
  app.post('/api/feeds/folders', (req, res) => res.json({ name: feeds.addFolder(req.body.name) }))
  app.post('/api/feeds/folders/rename', (req, res) => res.json({ name: feeds.renameFolder(String(req.body.from ?? ''), req.body.name) }))
  app.post('/api/feeds/folders/delete', (req, res) => {
    feeds.deleteFolder(String(req.body.name ?? ''))
    res.json({ ok: true })
  })

  // Marks all a folder of the feeds shows read, and returns the items, for undoing it.
  app.post('/api/feeds/read', (req, res) => res.json({ uids: feeds.markRead(String(req.body.path ?? 'INBOX')) }))

  app.delete('/api/feeds/:id', (req, res) => {
    feeds.unsubscribe(req.params.id)
    res.json({})
  })

  // The feeds as OPML, to take to another reader, and following the feeds of another reader's OPML, given as { text }.
  app.get('/api/feeds/opml', (req, res) => {
    res.attachment('Dispatch feeds.opml').type('text/x-opml').send(feeds.exportOpml())
  })

  app.post('/api/feeds/opml', async (req, res) => {
    const result = await feeds.importOpml(String(req.body.text ?? ''))
    if (result.added) broadcast({ type: 'mail', accountId: FEEDS })
    res.json(result)
  })

  /**
   * A feed's site's icon. It is only ever one of the images feeds.ts knows, and is sent so that nothing reads it as more.
   */
  const sendIcon = (res: import('../api/routes.js').Res<unknown>, icon: { type: string | null; data: Buffer } | null | undefined) => {
    if (!icon) return res.status(404).end()
    inert(res).set('cache-control', 'private, max-age=86400').type(icon.type).send(icon.data)
  }
  app.get('/api/feeds/:id/icon', (req, res) => sendIcon(res, feeds.icon(req.params.id)))

  app.get('/api/feeds/items/:uid/icon', async (req, res) => {
    sendIcon(res, await feeds.pageIcon(req.params.uid))
  })

  // Fetches every feed now, or one, as Refresh asks.
  app.post('/api/feeds/refresh', async (req, res) => {
    if (req.body.id != null && typeof req.body.id !== 'string') throw misfit()
    const ids = req.body.id ? [req.body.id] : feeds.list().map((f) => f.id)
    let shown = 0
    for (const id of ids) shown += await feeds.refresh(id)
    res.json({ new: shown })
  })
}

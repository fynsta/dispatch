import { FEEDS } from '../mail/listed.ts'
import { inert, misfit, type Context } from './shared.ts'
import type { App } from '../api/feeds.js'
import type { Res } from '../api/routes.js'
import * as store from '../feeds/store.ts'
import * as following from '../feeds/following.ts'
import * as folders from '../feeds/folders.ts'
import * as reading from '../feeds/reading.ts'
import * as fetching from '../feeds/fetching.ts'
import { preview } from '../feeds/linkpreview.ts'

export function feedsRoutes(app: App, { broadcast }: Context) {
  const tellFolders = () => broadcast({ type: 'folders', accountId: FEEDS })
  const tellItems = () => broadcast({ type: 'mail', accountId: FEEDS })
  const tellBoth = () => (tellFolders(), tellItems())

  app.get('/api/feeds', (req, res) => res.json(store.list()))

  app.post('/api/feeds', async (req, res) => {
    const feed = await following.subscribe(req.body.url)
    tellBoth()
    res.json(feed)
  })
  app.post('/api/feeds/find', async (req, res) => res.json(await following.discover(req.body.url)))

  app.patch('/api/feeds/:id', async (req, res) => {
    if (req.body.url !== undefined) await following.changeAddress(req.params.id, req.body.url)
    if (req.body.title !== undefined) following.rename(req.params.id, req.body.title)
    if (req.body.folder !== undefined) folders.moveToFolder(req.params.id, req.body.folder)
    if ('articles' in req.body) following.setArticles(req.params.id, Boolean(req.body.articles))
    if (req.body.folder !== undefined || req.body.url !== undefined) tellBoth()
    else tellFolders()
    res.json(store.list().find((feed) => feed.id === req.params.id) ?? {})
  })

  app.post('/api/feeds/folders', (req, res) => {
    const name = folders.addFolder(req.body.name)
    tellFolders()
    res.json({ name })
  })
  app.post('/api/feeds/folders/rename', (req, res) => {
    const name = folders.renameFolder(String(req.body.from ?? ''), req.body.name)
    tellBoth()
    res.json({ name })
  })
  app.post('/api/feeds/folders/delete', (req, res) => {
    folders.deleteFolder(String(req.body.name ?? ''))
    tellBoth()
    res.json({})
  })

  app.post('/api/feeds/read', (req, res) => {
    const uids = reading.markRead(String(req.body.path ?? 'INBOX'))
    tellItems()
    res.json({ uids })
  })

  app.delete('/api/feeds/:id', (req, res) => {
    following.unsubscribe(req.params.id)
    tellBoth()
    res.json({})
  })

  app.get('/api/feeds/opml', (req, res) => {
    res.attachment('Dispatch feeds.opml').type('text/x-opml').send(following.exportOpml())
  })

  app.post('/api/feeds/opml', async (req, res) => {
    const result = await following.importOpml(String(req.body.text ?? ''))
    if (result.added) tellBoth()
    res.json(result)
  })

  const sendIcon = (res: Res<unknown>, icon: { type: string | null; data: Buffer } | null | undefined) => {
    if (!icon) return res.status(404).end()
    inert(res).set('cache-control', 'private, max-age=86400').type(icon.type).send(icon.data)
  }
  app.get('/api/feeds/:id/icon', (req, res) => sendIcon(res, fetching.icon(req.params.id)))

  app.get('/api/feeds/items/:uid/icon', async (req, res) => {
    sendIcon(res, await reading.pageIcon(req.params.uid))
  })

  app.get('/api/feeds/preview', async (req, res) => {
    res.json({ preview: await preview(String(req.query.url ?? '')) })
  })

  app.post('/api/feeds/refresh', async (req, res) => {
    if (typeof req.body.path !== 'string') throw misfit()
    const { shown, edited } = await fetching.refreshEach(fetching.feedsIn(req.body.path).map((feed) => feed.id))
    if (shown || edited) tellItems()
    res.json({ new: shown })
  })

  app.post('/api/feeds/open', (req, res) => {
    if (typeof req.body.path !== 'string') throw misfit()
    fetching.soon(req.body.path).catch(() => {})
    res.json({})
  })
}

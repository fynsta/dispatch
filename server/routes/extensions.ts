import { dataOf, listExtensions, saveData, scriptOf } from '../extensions/extensions.ts'
import { t } from '../text/words.ts'
import { refusal } from '../refusal.ts'
import type { App } from '../api/extensions.js'

/** Routes for extensions: which there are, the scripts of those turned on, and the data each keeps. */
export function extensionsRoutes(app: App) {
  app.get('/api/extensions', (req, res) => res.json(listExtensions()))

  app.get('/api/extensions/:id/main.js', (req, res) => {
    const path = scriptOf(req.params.id)
    if (!path) throw refusal(404, t('No such extension is on.'))
    res.type('text/javascript').set('cache-control', 'no-store').sendFile(path)
  })

  app.get('/api/extensions/:id/data', (req, res) => res.json({ data: dataOf(req.params.id) }))
  app.put('/api/extensions/:id/data', (req, res) => (saveData(req.params.id, req.body.data ?? null), res.json({})))
}

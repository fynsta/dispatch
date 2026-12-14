import { dataOf, listExtensions, saveData, scriptOf } from '../extensions/extensions.ts'
import { t } from '../text/words.ts'
import { refusal } from '../refusal.ts'
import { routes } from '../api/extensions.ts'
import { serving } from './serving.ts'
import type { Express } from 'express'

export function extensionsRoutes(server: Express) {
  const app = serving(server, routes)
  app.get('/api/extensions', (req, res) => res.json(listExtensions()))

  app.get('/api/extensions/:id/main.js', (req, res) => {
    const path = scriptOf(req.params.id)
    if (!path) throw refusal(404, t('No such extension is on.'))
    res.type('text/javascript').set('cache-control', 'no-store').sendFile(path, { dotfiles: 'allow' })
  })

  app.get('/api/extensions/:id/data', (req, res) => res.json({ data: dataOf(req.params.id) }))
  app.put('/api/extensions/:id/data', (req, res) => (saveData(req.params.id, req.body.data ?? null), res.json({})))
}

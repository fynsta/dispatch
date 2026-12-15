import { getAccount } from '../accounts/accounts.ts'
import { hideTasks, showTasks } from '../allowed.ts'
import { refusal } from '../refusal.ts'
import { isOn, updateSettings } from '../settings.ts'
import * as log from '../log.ts'
import * as tasks from '../tasks/tasks.ts'
import * as appleReminders from '../tasks/reminders.ts'
import { t } from '../text/words.ts'
import { privacyPane } from '../system/privacy.ts'
import { inert, shown, type Context } from './shared.ts'
import * as reading from '../tasks/reading.ts'
import * as syncing from '../tasks/syncing.ts'
import * as files from '../tasks/files.ts'
import { told } from '../tasks/waiting.ts'
import { routes, type Task } from '../api/tasks.ts'
import { serving } from './serving.ts'
import type { Express } from 'express'

function found(task: Task | null | undefined, missing = t('That task is no longer there.')) {
  if (!task) throw refusal(404, missing)
  return task
}

export function tasksRoutes(server: Express, { openExternal }: Context) {
  const app = serving(server, routes)
  app.get('/api/tasks', (req, res) =>
    res.json({ lists: reading.lists(), tasks: reading.all(), reminders: { here: appleReminders.available(), shown: appleReminders.shown() } }),
  )

  app.post('/api/tasks/reminders', async (req, res) => {
    if (!appleReminders.available()) throw refusal(400, t('Apple’s Reminders show only on a Mac.'))
    // macOS asks only once; after a refusal only System Settings can allow it.
    if ((await appleReminders.ask()) !== 'full') throw refusal(403, t('Allow Dispatch to see your Reminders in System Settings → Privacy & Security → Reminders.'), { privacy: true })
    updateSettings({ reminders: true })
    log.info('tasks: Reminders shown')
    await syncing.showReminders(isOn('tasks'))
    res.json({ lists: reading.lists() })
  })
  app.delete('/api/tasks/reminders', async (req, res) => {
    updateSettings({ reminders: false })
    await syncing.showReminders(false)
    res.json({ lists: reading.lists() })
  })
  app.post('/api/tasks/reminders/privacy', (req, res) => {
    const pane = privacyPane('reminders')
    if (pane) openExternal?.(pane)
    res.json({})
  })

  app.post('/api/tasks', async (req, res) => {
    const { list, mail: from, ...fields } = req.body
    const mail = from?.messageId ? from : undefined
    res.json(found(await tasks.create(list ?? reading.firstList(), fields, { mail }), t('The task is made but doesn’t show yet.')))
  })

  app.patch('/api/tasks/:id', async (req, res) => res.json(found(await tasks.change(req.params.id, req.body))))

  app.post('/api/tasks/:id/files', async (req, res) => res.json(found(await files.attach(req.params.id, req.body))))

  app.delete('/api/tasks/:id/files/:file', async (req, res) => res.json(found(await files.detach(req.params.id, req.params.file))))

  app.get('/api/tasks/files/:file', async (req, res) => {
    const file = await files.file(req.params.file)
    if (!file) throw refusal(404, t('That file is no longer there.'))
    inert(res).attachment(file.name).type(file.type).send(file.content)
  })

  app.delete('/api/tasks/:id', async (req, res) => res.json({ gone: await tasks.remove(req.params.id) }))

  app.post('/api/tasks/restore', async (req, res) => {
    if (!req.body.gone.length) throw refusal(400, t('There is nothing to make again.'))
    res.json(found(await tasks.restore(req.body.gone)))
  })

  app.post('/api/accounts/:id/tasks', async (req, res) => res.json(shown(await showTasks(getAccount(req.params.id)))))

  app.delete('/api/accounts/:id/tasks', (req, res) => res.json(shown(hideTasks(req.params.id))))

  app.patch('/api/tasks/lists/:id', (req, res) => res.json(tasks.changeList(req.params.id, req.body)))
  app.post('/api/tasks/lists', (req, res) => res.json(tasks.makeList(req.body)))
  app.delete('/api/tasks/lists/:id', (req, res) => res.json({ deleted: tasks.deleteList(req.params.id) }))

  app.post('/api/tasks/order', (req, res) => (tasks.order(req.body.ids), res.json({})))

  app.post('/api/tasks/refresh', async (req, res) => {
    const changed = await syncing.refreshNow()
    if (changed) told()
    res.json({ changed })
  })
}

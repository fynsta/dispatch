import { getAccount, listAccounts, saveAccount } from '../accounts/accounts.ts'
import { showTasks } from '../accounts/allowed.ts'
import { tasksOn, updateSettings } from '../settings.ts'
import * as cache from '../mail/cache.ts'
import * as log from '../log.ts'
import * as tasks from '../tasks/tasks.ts'
import * as appleReminders from '../tasks/reminders.ts'
import { t } from '../text/words.ts'
import { inert, shown, type Context } from './shared.ts'
import type { App, Task } from '../api/tasks.js'
import * as reading from '../tasks/reading.ts'
import * as syncing from '../tasks/syncing.ts'
import * as files from '../tasks/files.ts'
import * as db from '../tasks/db.ts'

/** Routes for tasks: lists, tasks, their files and reminders. */
export function tasksRoutes(app: App, { broadcast, openExternal, remindersShown }: Context) {
  // Lists and tasks (tasks.ts): listing, creating, changing, deleting and fetching. A task made from mail carries `mail`,
  // { messageId, accountId, subject, from, address, date }; if only the task's server knew the mail, or the task predates
  // keeping the sender's address, the details are filled in from the local mail copy.
  const withMail = (given: Partial<Task> | null) => {
    const task = given as Task
    if (!task?.mail || (task.mail.subject && task.mail.address)) return task
    for (const account of listAccounts()) {
      const found = cache.withMessageId(account.id, task.mail.messageId)
      if (found) return { ...task, mail: { ...task.mail, accountId: account.id, subject: found.subject, from: found.from?.name || found.from?.address || null, address: found.from?.address ?? null, date: found.date } }
    }
    return task
  }
  // `reminders`: whether Apple's Reminders can be shown here (a Mac) and whether they are.
  app.get('/api/tasks', (req, res) =>
    res.json({ lists: reading.lists(), tasks: reading.all().map(withMail), reminders: { here: appleReminders.available(), shown: remindersShown() } }),
  )

  // Shows Apple's Reminders once the user allows access when macOS asks. If refused, `privacy` is set: macOS asks only
  // once, after which only System Settings can allow it, which /api/tasks/reminders/privacy opens.
  app.post('/api/tasks/reminders', async (req, res) => {
    if (!appleReminders.available()) return res.status(400).json({ error: t('Apple’s Reminders show only on a Mac.') })
    if ((await appleReminders.ask()) !== 'full') {
      return res.status(403).json({ error: t('Dispatch may not see your Reminders. Allow it in System Settings → Privacy & Security → Reminders.'), privacy: true })
    }
    updateSettings({ reminders: true })
    log.info('tasks: Reminders shown')
    await syncing.showReminders(tasksOn())
    broadcast({ type: 'tasks' })
    res.json({ lists: reading.lists() })
  })
  app.delete('/api/tasks/reminders', async (req, res) => {
    updateSettings({ reminders: false })
    await syncing.showReminders(false)
    broadcast({ type: 'tasks' })
    res.json({ lists: reading.lists() })
  })
  app.post('/api/tasks/reminders/privacy', (req, res) => {
    openExternal?.('x-apple.systempreferences:com.apple.preference.security?Privacy_Reminders')
    res.json({})
  })

  app.post('/api/tasks', async (req, res) => {
    const { list, mail: from, ...fields } = req.body
    const mail = from?.messageId ? from : undefined
    const task = await tasks.create(String(list ?? reading.firstList()), fields, { mail })
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  app.patch('/api/tasks/:id', async (req, res) => {
    const task = await tasks.change(req.params.id, req.body)
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  // A task's files: add one (filename, contentType, bytes in base64), remove one, or fetch one to open or save.
  app.post('/api/tasks/:id/files', async (req, res) => {
    const task = await files.attach(req.params.id, req.body)
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  app.delete('/api/tasks/:id/files/:file', async (req, res) => {
    const task = await files.detach(req.params.id, req.params.file)
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  app.get('/api/tasks/files/:file', async (req, res) => {
    const file = await files.file(req.params.file)
    if (!file) return res.status(404).json({ error: t('That file is no longer there.') })
    inert(res).attachment(file.name).type(file.type).send(file.content)
  })

  app.delete('/api/tasks/:id', async (req, res) => {
    const gone = await tasks.remove(req.params.id)
    broadcast({ type: 'tasks' })
    res.json({ gone })
  })

  // Undoes a delete, given what DELETE returned.
  app.post('/api/tasks/restore', async (req, res) => {
    if (!Array.isArray(req.body.gone) || !req.body.gone.length) return res.status(400).json({ error: t('There is nothing to make again.') })
    const task = await tasks.restore(req.body.gone)
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  // Shows a Google or Microsoft account's tasks once it allows them; an IMAP account's come with its calendars.
  app.post('/api/accounts/:id/tasks', async (req, res) => res.json(shown(await showTasks(getAccount(req.params.id)))))

  app.delete('/api/accounts/:id/tasks', (req, res) => {
    const { tasks: _, ...account } = getAccount(req.params.id)
    db.forget(account.id)
    const saved = saveAccount({ ...account, tasks: false })
    broadcast({ type: 'tasks' })
    res.json(shown(saved))
  })

  // Shows or hides a list in the views (Dispatch only). Lists local to this Mac can also be renamed, recolored, created
  // and deleted.
  app.patch('/api/tasks/lists/:id', (req, res) => {
    const list = tasks.changeList(req.params.id, req.body)
    broadcast({ type: 'tasks' })
    res.json(list)
  })
  app.post('/api/tasks/lists', (req, res) => {
    const list = tasks.makeList(req.body)
    broadcast({ type: 'tasks' })
    res.json(list)
  })
  app.delete('/api/tasks/lists/:id', (req, res) => {
    const deleted = tasks.deleteList(req.params.id)
    broadcast({ type: 'tasks' })
    res.json({ deleted })
  })

  // Reorders tasks (⌥↑, ⌥↓ or dragging).
  app.post('/api/tasks/order', (req, res) => {
    tasks.order(req.body.ids)
    broadcast({ type: 'tasks' })
    res.json({})
  })

  app.post('/api/tasks/refresh', async (req, res) => {
    const changed = await syncing.refreshNow()
    if (changed) broadcast({ type: 'tasks' })
    res.json({ changed })
  })
}

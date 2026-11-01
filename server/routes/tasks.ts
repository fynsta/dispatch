import { getAccount, listAccounts, saveAccount } from '../accounts/accounts.ts'
import { updateSettings } from '../settings.ts'
import * as cache from '../mail/cache.ts'
import * as log from '../log.ts'
import * as mail from '../mail/mail.ts'
import * as tasks from '../tasks/tasks.ts'
import * as appleReminders from '../tasks/reminders.ts'
import { t } from '../words.ts'
import { inert, shown } from './shared.ts'

/**
 * Tasks: the lists and their tasks, their files and reminders.
 */
export function tasksRoutes(app: import('../api/tasks.js').App, { broadcast, openExternal, remindersShown, showTasks, tasksOn }: import('./shared.ts').Context) {
  // Tasks (see tasks.js): the lists and every task, and making, changing, deleting and fetching them. A task made from
  // mail carries `mail`, { messageId, accountId, subject, from, address, date }; one whose server alone knew its mail, or
  // made before the sender's address was kept, gets what the copy of mail on this Mac has of it.
  const withMail = (given: Partial<import('../api/tasks.js').Task> | null) => {
    const task = given as import('../api/tasks.js').Task
    if (!task?.mail || (task.mail.subject && task.mail.address)) return task
    for (const account of listAccounts()) {
      const found = cache.withMessageId(account.id, task.mail.messageId)
      if (found) return { ...task, mail: { ...task.mail, accountId: account.id, subject: found.subject, from: found.from?.name || found.from?.address || null, address: found.from?.address ?? null, date: found.date } }
    }
    return task
  }
  // `reminders`: whether Apple's Reminders can be shown here, on a Mac, and whether they are.
  app.get('/api/tasks', (req, res) =>
    res.json({ lists: tasks.lists(), tasks: tasks.all().map(withMail), reminders: { here: appleReminders.available(), shown: remindersShown() } }),
  )

  // Shows Apple's Reminders, once macOS has asked the user and they allowed it, and no longer. Refused, `privacy` says so:
  // macOS asks only once, and after that only System Settings allows it, which /api/tasks/reminders/privacy opens.
  app.post('/api/tasks/reminders', async (req, res) => {
    if (!appleReminders.available()) return res.status(400).json({ error: t('Apple’s Reminders show only on a Mac.') })
    if ((await appleReminders.ask()) !== 'full') {
      return res.status(403).json({ error: t('Dispatch may not see your Reminders. Allow it in System Settings → Privacy & Security → Reminders.'), privacy: true })
    }
    updateSettings({ reminders: true })
    log.info('tasks: Reminders shown')
    await tasks.showReminders(tasksOn())
    broadcast({ type: 'tasks' })
    res.json({ lists: tasks.lists() })
  })
  app.delete('/api/tasks/reminders', async (req, res) => {
    updateSettings({ reminders: false })
    await tasks.showReminders(false)
    broadcast({ type: 'tasks' })
    res.json({ lists: tasks.lists() })
  })
  app.post('/api/tasks/reminders/privacy', (req, res) => {
    openExternal?.('x-apple.systempreferences:com.apple.preference.security?Privacy_Reminders')
    res.json({})
  })

  app.post('/api/tasks', async (req, res) => {
    const { list, mail: from, ...fields } = req.body
    const mail = from?.messageId ? from : undefined
    const task = await tasks.create(String(list ?? tasks.firstList()), fields, { mail })
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  app.patch('/api/tasks/:id', async (req, res) => {
    const task = await tasks.change(req.params.id, req.body)
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  // A task's files: one added (filename, contentType and its bytes in base64), one taken away, and one to open or save.
  app.post('/api/tasks/:id/files', async (req, res) => {
    const task = await tasks.attach(req.params.id, req.body)
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  app.delete('/api/tasks/:id/files/:file', async (req, res) => {
    const task = await tasks.detach(req.params.id, req.params.file)
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  app.get('/api/tasks/files/:file', async (req, res) => {
    const file = await tasks.file(req.params.file)
    if (!file) return res.status(404).json({ error: t('That file is no longer there.') })
    inert(res).attachment(file.name).type(file.type).send(file.content)
  })

  app.delete('/api/tasks/:id', async (req, res) => {
    const gone = await tasks.remove(req.params.id)
    broadcast({ type: 'tasks' })
    res.json({ gone })
  })

  // Takes back a delete: what DELETE answered with.
  app.post('/api/tasks/restore', async (req, res) => {
    if (!Array.isArray(req.body.gone) || !req.body.gone.length) return res.status(400).json({ error: t('There is nothing to make again.') })
    const task = await tasks.restore(req.body.gone)
    broadcast({ type: 'tasks' })
    res.json(withMail(task))
  })

  // Shows a Google or Microsoft account's tasks, once it allows Dispatch them, and no longer; an IMAP account's come with
  // its calendars.
  app.post('/api/accounts/:id/tasks', async (req, res) => res.json(shown(await showTasks(getAccount(req.params.id)))))

  app.delete('/api/accounts/:id/tasks', (req, res) => {
    const { tasks: _, ...account } = getAccount(req.params.id)
    tasks.forget(account.id)
    const saved = saveAccount({ ...account, tasks: false })
    broadcast({ type: 'tasks' })
    res.json(shown(saved))
  })

  // Shows or hides a list in the views, in Dispatch alone; one on this Mac also takes another name or color, and more are
  // made and deleted.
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

  // Tasks put in another order among themselves, as ⌥↑ and ⌥↓ or dragging do.
  app.post('/api/tasks/order', (req, res) => {
    tasks.order(req.body.ids)
    broadcast({ type: 'tasks' })
    res.json({})
  })

  app.post('/api/tasks/refresh', async (req, res) => {
    const changed = await tasks.refreshNow()
    if (changed) broadcast({ type: 'tasks' })
    res.json({ changed })
  })
}

import { getAccount } from '../accounts/accounts.ts'
import { jobs } from '../mail/schedule.ts'
import * as kept from '../mail/kept.ts'
import * as link from '../link.ts'
import * as outbox from '../mail/outbox.ts'
import * as schedule from '../mail/schedule.ts'
import { sourceOf } from '../mail/sources.ts'
import { t } from '../words.ts'
import { couldNotDiscard, isTime, misfit, newestCopy, withRest, type Context } from './shared.ts'
import type { App } from '../api/later.js'
import type { Restored } from '../api/mail.js'

/** Routes for deferred actions: snoozing, sending later, reminders, and undoing moves. */
export function laterRoutes(app: App, { move }: Context) {
  // This Mac's jobs plus those of the linked Dispatch server.
  const allJobs = () => [...link.remoteJobs(), ...jobs()]
  app.get('/api/scheduled', (req, res) => res.json(schedule.list(allJobs())))

  app.get('/api/reminders', (req, res) => res.json(schedule.reminders(allJobs())))

  // Snoozes conversations ({ items, ids, threadId } each) until `at`; the response is like /api/move's.
  app.post('/api/snooze', async (req, res) => {
    if (!isTime(req.body.at)) return res.status(400).json({ error: t('That is not a time.') })
    res.json({ undo: await schedule.snooze(await withRest(req.body.threads), req.body.at) })
  })

  // Schedules a message for `at`; the draft it was saved as is deleted, as when sending immediately.
  app.post('/api/schedule', async (req, res) => {
    const { draft, at } = req.body
    if (!isTime(at)) return res.status(400).json({ error: t('That is not a time.') })
    const { saved, kept: keptAs, ...message } = draft
    getAccount(message.accountId)
    const id = schedule.sendLater(message, at)
    if (keptAs) kept.forget(keptAs)
    const copy = await newestCopy(keptAs, saved)
    if (copy) await outbox.discard(getAccount(copy.accountId), copy).catch(couldNotDiscard(copy))
    res.json({ id })
  })

  // Removes a message from the schedule and returns it as a draft to keep editing.
  app.post('/api/unschedule', async (req, res) => {
    const draft = schedule.unschedule(req.body.id) ?? (await link.take(req.body.id))?.draft
    if (!draft) return res.status(404).json({ error: t('That message has been sent already.') })
    res.json(draft)
  })

  // Undoes moves; returns each message's folder and its new UID there.
  app.post('/api/restore', async (req, res) => {
    if (!Array.isArray(req.body.moves)) throw misfit()
    const restored: Restored[] = []
    for (const move of req.body.moves) {
      // A snooze local to Dispatch moved nothing on the server; cancelling it just returns the messages in place.
      if (move.here) {
        schedule.unsnoozeHere(move.here)
        restored.push(...move.messages.map((message) => ({ accountId: move.accountId, folder: move.to, was: message.was, uid: message.uid })))
        continue
      }
      const messages = await sourceOf(move.accountId).restore(move)
      schedule.forget(move.accountId, move.from, move.messages)
      link.forget(move.accountId, move.from, move.messages)
      restored.push(...(messages ?? []).map((message) => ({ accountId: move.accountId, folder: move.to, ...message })))
    }
    res.json({ restored })
  })

  app.post('/api/unremind', async (req, res) => {
    if (!schedule.unremind(req.body.id) && !(await link.take(req.body.id))) return res.status(404).json({ error: t('That reminder has gone already.') })
    res.json({})
  })
}

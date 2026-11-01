import { getAccount } from '../accounts/accounts.ts'
import { jobs } from '../mail/schedule.ts'
import * as kept from '../mail/kept.ts'
import * as link from '../link.ts'
import * as outbox from '../mail/outbox.ts'
import * as schedule from '../mail/schedule.ts'
import { sourceOf } from '../mail/sources.ts'
import { t } from '../words.ts'
import { couldNotDiscard, isTime, misfit, newestCopy, withRest } from './shared.ts'

/**
 * What happens later: snoozing, sending later, reminders, and putting back what was done.
 */
export function laterRoutes(app: import('../api/later.js').App, { move }: import('./shared.ts').Context) {
  // This Mac's jobs, and those of the Dispatch server it is linked to.
  const allJobs = () => [...link.remoteJobs(), ...jobs()]
  app.get('/api/scheduled', (req, res) => res.json(schedule.list(allJobs())))

  app.get('/api/reminders', (req, res) => res.json(schedule.reminders(allJobs())))

  // Snoozes conversations, { items, ids, threadId } each, until `at`; answers like /api/move.
  app.post('/api/snooze', async (req, res) => {
    if (!isTime(req.body.at)) return res.status(400).json({ error: t('That is not a time.') })
    res.json({ undo: await schedule.snooze(await withRest(req.body.threads), req.body.at) })
  })

  // Sends a message at `at` instead of now; the draft it was saved as goes, as when it is sent.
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

  // Takes a message off the schedule and returns it as a draft to write on.
  app.post('/api/unschedule', async (req, res) => {
    const draft = schedule.unschedule(req.body.id) ?? (await link.take(req.body.id))?.draft
    if (!draft) return res.status(404).json({ error: t('That message has been sent already.') })
    res.json(draft)
  })

  // Undoes moves: returns, for each message, its folder and its new UID there.
  app.post('/api/restore', async (req, res) => {
    if (!Array.isArray(req.body.moves)) throw misfit()
    const restored: import('../api/mail.js').Restored[] = []
    for (const move of req.body.moves) {
      // A snooze for the user alone moved nothing: calling it off brings the messages back where they are.
      if (move.here) {
        schedule.unsnoozeHere(move.here)
        restored.push(...move.messages.map((m) => ({ accountId: move.accountId, folder: move.to, was: m.was, uid: m.uid })))
        continue
      }
      const messages = await sourceOf(move.accountId).restore(move)
      schedule.forget(move.accountId, move.from, move.messages)
      link.forget(move.accountId, move.from, move.messages)
      restored.push(...(messages ?? []).map((m) => ({ accountId: move.accountId, folder: move.to, ...m })))
    }
    res.json({ restored })
  })

  app.post('/api/unremind', async (req, res) => {
    if (!schedule.unremind(req.body.id) && !(await link.take(req.body.id))) return res.status(404).json({ error: t('That reminder has gone already.') })
    res.json({})
  })
}

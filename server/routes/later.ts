import { getAccount } from '../accounts/accounts.ts'
import * as handedJobs from '../mail/handedJobs.ts'
import { discardCopies } from '../mail/outgoing.ts'
import * as schedule from '../mail/schedule.ts'
import { refusal } from '../refusal.ts'
import { t } from '../text/words.ts'
import { needsTime, withRest } from './shared.ts'
import { routes } from '../api/later.ts'
import { serving } from './serving.ts'
import type { Express } from 'express'

export function laterRoutes(server: Express) {
  const app = serving(server, routes)
  const allJobs = () => [...handedJobs.remoteJobs(), ...schedule.jobs()]
  app.get('/api/scheduled', (req, res) => res.json(schedule.list(allJobs())))

  app.get('/api/reminders', (req, res) => res.json(schedule.reminders(allJobs())))

  app.post('/api/snooze', async (req, res) => {
    needsTime(req.body.at)
    res.json({ undo: await schedule.snooze(await withRest(req.body.threads), req.body.at) })
  })

  app.post('/api/schedule', async (req, res) => {
    const { draft, at } = req.body
    needsTime(at)
    const { saved, kept: keptAs, ...message } = draft
    getAccount(message.accountId)
    const id = schedule.sendLater(message, at)
    await discardCopies(keptAs, saved)
    res.json({ id })
  })

  app.post('/api/unschedule', async (req, res) => {
    const taken = async () => {
      const job = await handedJobs.take(req.body.id)
      return job?.kind === 'send' ? job.draft : undefined
    }
    const draft = schedule.unschedule(req.body.id) ?? (await taken())
    if (!draft) throw refusal(404, t('That message has been sent already.'))
    res.json(draft)
  })

  app.post('/api/restore', async (req, res) => {
    res.json({ restored: await schedule.undoMoves(req.body.moves) })
  })

  app.post('/api/unremind', async (req, res) => {
    if (!schedule.unremind(req.body.id) && !(await handedJobs.take(req.body.id))) throw refusal(404, t('That reminder has gone already.'))
    res.json({})
  })
}

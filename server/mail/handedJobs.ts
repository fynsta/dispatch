import { addPart, announce, call, hearing, linked } from '../link.ts'
import * as log from '../log.ts'
import { onMoved } from './moving.ts'
import { jobs, saveJobs, unsnoozed, type Job } from './schedule.ts'
import { addWoken } from './woken.ts'
import type { Snoozing } from '../api/mail.js'

/*
 * The schedule's jobs on the linked Dispatch server (link.ts). Jobs are created here and handed over as soon as the
 * server answers; they then leave this Mac, so each job runs in one place only. Jobs the server can't do stay here: a
 * message being sent, one to sign or encrypt (the keys stay on the Mac), and a snooze moved offline whose messages have
 * no UIDs yet.
 */

let remote: Job[] = [] // the server's jobs as last fetched
let fetchedHearing = false // whether they were fetched while the server's news was heard

/** Whether the server could do `job` without this Mac. */
export function handable(job: Job) {
  // A message held for undo stays on this Mac, which sends or recalls it.
  if (job.kind === 'send') return !job.sending && !job.held && !job.draft.sign && !job.draft.encrypt
  if (job.kind === 'snooze') return job.messages.every((message) => (message.uid ?? 0) > 0)
  return true
}

/** The server's jobs as last fetched; the schedule lists them with this Mac's own. */
export const remoteJobs = () => (linked() ? remote : [])

/** Takes a job back from the server to edit or drop it; null if it has gone or is being sent. */
export async function take(id: string) {
  if (!linked()) return null
  const { job } = await call('DELETE /api/link/jobs/:id', undefined, { params: { id } }).catch((error) => {
    if (error.status === 404) return { job: null }
    throw error
  })
  remote = remote.filter((remoteJob) => remoteJob.id !== id)
  return job ?? null
}

async function fetchJobs() {
  const before = JSON.stringify(remote)
  remote = await call('GET /api/link/jobs')
  if (JSON.stringify(remote) !== before) announce({ type: 'scheduled' })
  await fetchWoken()
}

/** Mail the server woke from snoozing goes to the top of the list here too. */
async function fetchWoken() {
  const added = addWoken(...(await call('GET /api/link/woken')))
  for (const accountId of new Set(added.map((w) => w.accountId))) announce({ type: 'mail', accountId })
}

/**
 * Tells the server that messages left a folder here, so they're no longer snoozed there; returns the server's snoozes
 * they leave, for undoing the move to snooze them again.
 */
export function forget(accountId: string, folder: string, items: { uid?: number | null; messageId?: string | null }[]): Snoozing[] {
  if (!linked()) return []
  const { after, ended } = unsnoozed(remote, accountId, folder, items)
  if (!ended.length) return []
  remote = after
  call('POST /api/link/forget', { accountId, folder, items: items.map(({ uid, messageId }) => ({ uid, messageId })) })
    .then(() => fetchJobs())
    .catch((error) => log.warn('link: could not tell the server that snoozed mail moved', { account: accountId, error }))
  return ended
}
onMoved(({ accountId, folder, items }) => forget(accountId, folder, items))

addPart('jobs', {
  async hand() {
    // A job leaves this Mac only once the server has it; jobs created meanwhile stay.
    const handing = jobs().filter(handable)
    if (handing.length) {
      await call('POST /api/link/jobs', { jobs: handing })
      const ids = new Set(handing.map((job) => job.id))
      saveJobs(jobs().filter((job) => !ids.has(job.id)))
      log.info('link: handed jobs to the Dispatch server', { jobs: handing.length })
    }
    // While its news is heard, the server tells when its jobs change; asked once more after hearing it again, for what
    // was missed meanwhile.
    if (handing.length || !hearing() || !fetchedHearing) {
      await fetchJobs()
      fetchedHearing = hearing()
    }
  },
  async takeBack() {
    try {
      for (const job of await call('GET /api/link/jobs')) {
        const back = await call('DELETE /api/link/jobs/:id', undefined, { params: { id: job.id } }).catch(() => null)
        if (back?.job && !jobs().some((existing) => existing.id === back.job.id)) saveJobs([...jobs(), back.job])
      }
    } finally {
      remote = []
      fetchedHearing = false
      announce({ type: 'scheduled' })
    }
  },
  hear: (event) => event.type === 'scheduled' && fetchJobs().catch(() => {}),
  status: () => ({ waiting: jobs().filter(handable).length, jobs: remote.length }),
})

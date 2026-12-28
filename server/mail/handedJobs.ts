import { addPart, announce, call, hearing, linked } from '../link.ts'
import * as log from '../log.ts'
import { onMoved } from './moving.ts'
import { jobs, saveJobs, unsnoozed, type Job } from './schedule.ts'
import { addWoken } from './woken.ts'
import type { Snoozing } from '../api/mail.ts'

let remote: Job[] = []
let fetchedHearing = false

export function handable(job: Job) {
  if (job.kind === 'send') return !job.sending && !job.held && !job.draft.sign && !job.draft.encrypt
  if (job.kind === 'snooze') return job.messages.every((message) => (message.uid ?? 0) > 0)
  return true
}

export const remoteJobs = () => (linked() ? remote : [])

const unanswered: Set<string> = new Set()

const givenBack = (id: string): Promise<Job | null> =>
  call('DELETE /api/link/jobs/:id', undefined, { params: { id } }).then(
    ({ job }) => job,
    (error) => {
      if (error.status === 404) return null
      throw error
    },
  )

export async function take(id: string) {
  if (!linked()) return null
  unanswered.delete(id)
  const job = await givenBack(id).catch((error) => {
    unanswered.add(id)
    fetchedHearing = false
    throw error
  })
  remote = remote.filter((remoteJob) => remoteJob.id !== id)
  return job
}

function keepHere(job: Job | null) {
  if (!job || jobs().some((existing) => existing.id === job.id)) return
  saveJobs([...jobs(), job])
  announce({ type: 'scheduled' })
}

async function keepUnanswered(listed: Job[]) {
  for (const id of [...unanswered]) {
    const job = listed.some((remoteJob) => remoteJob.id === id) ? null : await givenBack(id)
    if (unanswered.delete(id)) keepHere(job)
  }
}

async function fetchJobs() {
  const listed = await call('GET /api/link/jobs')
  await keepUnanswered(listed)
  const before = JSON.stringify(remote)
  remote = listed
  if (JSON.stringify(remote) !== before) announce({ type: 'scheduled' })
  await fetchWoken()
}

async function fetchWoken() {
  const added = addWoken(...(await call('GET /api/link/woken')))
  for (const accountId of new Set(added.map((w) => w.accountId))) announce({ type: 'mail', accountId })
}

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
    const handing = jobs().filter(handable)
    if (handing.length) {
      await call('POST /api/link/jobs', { jobs: handing })
      const ids = new Set(handing.map((job) => job.id))
      saveJobs(jobs().filter((job) => !ids.has(job.id)))
      log.info('link: handed jobs to the Dispatch server', { jobs: handing.length })
    }
    if (handing.length || !hearing() || !fetchedHearing) {
      await fetchJobs()
      fetchedHearing = hearing()
    }
  },
  async takeBack() {
    try {
      const listed = await call('GET /api/link/jobs')
      for (const id of new Set([...unanswered, ...listed.map((job) => job.id)])) keepHere(await take(id))
    } finally {
      remote = []
      fetchedHearing = false
      announce({ type: 'scheduled' })
    }
  },
  hear: (event) => event.type === 'scheduled' && fetchJobs().catch(() => {}),
  status: () => ({ waiting: jobs().filter(handable).length, jobs: remote.length }),
})

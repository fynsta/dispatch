import type { FetchMessageObject as Fetched, MailboxObject } from 'imapflow'
import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import * as cacheSources from './cacheSources.ts'
import * as log from '../log.ts'
import { endDownloading, startDownloading } from './downloading.ts'
import * as mailMessages from './messages.ts'
import * as mailWatch from './watch.ts'
import { backfill, wantingAny } from './syncBeyondHeaders.ts'
import { alive, connection, uidsIn, type Run } from './syncConnection.ts'
import { headersOf, inTurn } from './syncFailSafeFetch.ts'
import { changesIn, selected, statusOf, unchanged, type Found } from './syncFolderChanges.ts'
import { addWokenElsewhere } from './wokenElsewhere.ts'

const FIRST = 200
const BATCH = 1000

export async function syncFolder(run: Run, changed: () => void): Promise<{ changes: number; more: boolean }> {
  const { account, syncer, path } = run
  syncer.hangUps = 0
  if (!syncer.heard.delete(path) && !wantingAny(run) && (await unchanged(run))) {
    cache.markSynced(account.id, path)
    return { changes: 0, more: false }
  }
  const { found, added } = await copyChanges(run)
  if (!found.state?.complete) changed()
  const { done, more } = await backfill(run)
  if (found.gone.length || !found.state) cacheSources.sweepSources()
  const changes = found.gone.length + added + found.flags
  if (changes || Object.values(done).some(Boolean)) log.info('sync: synced', { account: account.id, folder: path, qresync: Boolean(found.qresync), new: added, gone: found.gone.length, flags: found.flags, ...done })
  if (changes || done.html || done.ids || done.invites) changed()
  // Gmail may announce new mail over IDLE many seconds after another connection already sees it.
  if (path === 'INBOX' && added) mailWatch.lookForNew(account.id)
  return { changes, more }
}

async function copyChanges(run: Run) {
  const { account, syncer, path } = run
  const client = await connection(run)
  const folder = await selected(client, path, cached.folder(account.id, path))
  alive(run)
  const uidvalidity = String(folder.box.uidValidity)
  const known = cached.folder(account.id, path)
  if (known && known.uidvalidity !== uidvalidity) startOver(run)
  const found = await changesIn(run, client, cached.folder(account.id, path), folder)
  const skipped = uidsIn(syncer.skipped, path)
  const wanted = found.missing.filter((uid) => !skipped.has(uid))
  await copyMessages(run, wanted, uidvalidity)
  alive(run)
  saveSynced(run, found, folder.box)
  endDownloading(account.id, path)
  return { found, added: wanted.length }
}

function startOver({ account, syncer, path }: Run) {
  cache.dropFolder(account.id, path)
  startDownloading(account.id, path)
  syncer.skipped.delete(path)
  syncer.suspect.delete(path)
}

async function copyMessages(run: Run, uids: number[], uidvalidity: string) {
  const { account, path } = run
  const keep = async (fetched: Map<number, Fetched>) => {
    const summarised = await mailMessages.summaries(account, path, [...fetched.values()], { full: true })
    cache.put(account.id, path, summarised)
    if (path === 'INBOX') addWokenElsewhere(account.id, summarised.map((m) => m.messageId))
    if (!cached.folder(account.id, path)) cache.saveFolder(account.id, path, { uidvalidity })
  }
  for (const list of inTurn(run, uids)) {
    for (let i = 0; i < list.length; ) await headersOf(run, list.slice(i, (i += i ? BATCH : FIRST)), keep)
  }
}

function saveSynced({ account, syncer, path }: Run, found: Found, box: MailboxObject) {
  const status = statusOf(box)
  const flagsChecked = found.allFlags || !found.state ? new Date().toISOString() : null
  cache.saveFolder(account.id, path, { uidvalidity: status.uidvalidity, modseq: status.modseq, complete: true, uidnext: status.uidNext || null, flagsChecked })
  syncer.seen.set(path, { status, at: Date.now() })
}

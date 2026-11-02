import { randomUUID } from 'node:crypto'
import * as log from '../log.ts'
import { settings, updateSettings } from '../settings.ts'
import { fingerprint, mergedOf, recordId } from './duplicates.ts'
import type { ContactRecord, Where } from './duplicates.ts'
import { savedRecords } from './pictures.ts'
import { contactPicture, lineOf, mayChange, nameOf } from './save-contact.ts'
import { say, told, wait, waitingOf } from './writing.ts'
import { t } from '../words.ts'

/*
 * One person's contacts in several accounts, linked by a merge (merge.ts), kept in sync from then on: each time the
 * contacts are read, each copy is compared with how it was last read. One that changed is written to the others whole,
 * so a number taken out goes from them too; where several changed between two reads, they are merged, so nothing is
 * lost. A copy deleted leaves its link, and is deleted nowhere else. What a copy is compared with is how it was read
 * after it was last written, never what was written, as a provider keeps some of it in its own way.
 */

/** How often the linked copies are compared; the accounts' lists themselves are read again each quarter hour (pictures.ts). */
const EVERY = 5 * 60_000
/** A copy missing from this many reads in a row was deleted, and leaves its link. */
const GONE = 3

/** A linked copy: where it is, its `fingerprint` as last read (null until it is read after being written). */
type Member = { id: string; place: Where; seen: string | null; missing: number }
export type Link = { id: string; members: Member[] }

const links = (): Link[] => settings().contactLinks ?? []
const keep = (list: Link[]) => updateSettings({ contactLinks: list.filter((l) => l.members.length > 1) })
/** The links as they are, and putting them back so, as Undo of a merge does. */
export { links as linksNow, keep as putBack }

/** Links the copies a merge keeps, one in each account, into one link with any they were in already; returns its ID. */
export function link(places: Where[]) {
  const ids = new Set(places.map(recordId))
  const joined = links().filter((l) => l.members.some((m) => ids.has(m.id)))
  const members = [...joined.flatMap((l) => l.members).filter((m) => !ids.has(m.id)), ...places.map((place) => ({ id: recordId(place), place, seen: null, missing: 0 }))]
  const id = randomUUID()
  keep([...links().filter((l) => !joined.includes(l)), { id, members }])
  return id
}

/** Whether `records` are all copies in one link, which keeps them in sync by itself. */
export const linked = (records: ContactRecord[]) => links().some((l) => records.every((r) => l.members.some((m) => m.id === r.id)))

const contentOf = (r: ContactRecord) => ({ name: r.name, organization: r.organization ?? '', title: r.title ?? '', addresses: r.addresses, details: r.details })

let running: Promise<void> | null = null

/** Compares the linked copies with how they were last read, and writes what changed in one to the others. */
export function syncLinks(records?: ContactRecord[]) {
  running ??= compare(records).finally(() => (running = null))
  return running
}

async function compare(given?: ContactRecord[]) {
  if (!links().length) return
  const records = given ?? (await savedRecords())
  const byId = new Map(records.map((r) => [r.id, r]))
  // A link whose copies are being written is compared once they are, and read again.
  const writing = new Set(waitingOf('edit').map((a) => a.link).filter(Boolean))
  const updated = new Map<string, Link>()
  let wrote = false
  for (const l of links()) {
    if (writing.has(l.id)) continue
    const here = l.members.flatMap((m) => (byId.has(m.id) ? [{ m, r: byId.get(m.id) as ContactRecord }] : []))
    const changed = here.filter(({ m, r }) => m.seen !== null && m.seen !== fingerprint(r)).map(({ r }) => r)
    const written = new Set<string>()
    if (changed.length) {
      const content = changed.length === 1 ? contentOf(changed[0]) : mergedOf([...changed, ...here.map(({ r }) => r).filter((r) => !changed.includes(r))])
      const targets = here.map(({ r }) => r).filter((r) => changed.length > 1 || r !== changed[0])
      const from = changed.find((r) => r.photo)
      const picture = from && targets.some((r) => !r.photo) ? await contactPicture(from.place).catch(() => null) : null
      for (const r of targets) {
        if (fingerprint({ ...r, ...content }) === fingerprint(r) && (r.photo || !picture)) continue
        try {
          await mayChange(r.place, { addresses: content.addresses, details: content.details })
        } catch (error) {
          say(t('Could not keep {name} in sync in {place}: {error}', { name: content.name || r.name, place: nameOf(r.place), error: (error as Error).message }))
          continue
        }
        wait({ kind: 'edit', link: l.id, line: lineOf(r.place), place: r.place, address: r.addresses[0] ?? content.addresses[0] ?? '', ...content, ...(picture && !r.photo && { picture }) })
        written.add(r.id)
        wrote = true
      }
      log.info('contacts: kept linked copies in sync', { changed: changed.length, written: written.size })
    }
    updated.set(l.id, {
      ...l,
      members: l.members
        .map((m) => {
          const r = byId.get(m.id)
          if (!r) return { ...m, missing: m.missing + 1 }
          return { ...m, missing: 0, seen: written.has(m.id) ? null : fingerprint(r) }
        })
        .filter((m) => m.missing < GONE),
    })
  }
  // Links made meanwhile, by a merge, are kept as they are.
  keep(links().map((l) => updated.get(l.id) ?? l))
  if (wrote) told()
}

/** Compares the linked copies every few minutes, and once now. */
export function start() {
  const tick = () => void syncLinks().catch((error) => log.warn('contacts: could not keep linked copies in sync', { error }))
  setInterval(tick, EVERY).unref()
  tick()
}

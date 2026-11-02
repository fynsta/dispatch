import { randomUUID } from 'node:crypto'
import * as log from '../log.ts'
import { settings, updateSettings } from '../settings.ts'
import { applied, contentOf, editsOf, fingerprint, recordId, unchanged } from './duplicates.ts'
import type { Content, ContactRecord, Edits, Where } from './duplicates.ts'
import { readSoon, savedRecords } from './pictures.ts'
import * as addressBooks from './addressbooks.ts'
import { contactPicture, lineOf, mayChange, nameOf } from './save-contact.ts'
import { say, told, wait, waitingOf } from './writing.ts'
import { t } from '../words.ts'

/*
 * One person's contacts in several accounts, linked by a merge (merge.ts), kept in sync from then on: each time the
 * contacts are read, each copy is compared with how it was last read, and what changed in it, field by field (a title
 * given anew, a number added, an address taken out), is made to the others, each written as it has its own fields.
 * Where two copies gave one field anew between two reads, the one their providers say changed last wins. A copy deleted
 * leaves its link, and is deleted nowhere else. What a copy is compared with is how it was read after it was last
 * written, never what was written, as a provider keeps some of it in its own way.
 */

/** How often the linked copies are compared, as often as the accounts are asked what changed (pictures.ts). */
const EVERY = 60_000
/** A copy missing from this many reads in a row was deleted, and leaves its link. */
const GONE = 3

/** A linked copy: where it is, and what it held as last read (null until it is read after being written). */
type Member = { id: string; place: Where; seen: { fingerprint: string; content: Content } | null; missing: number }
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

/** Where the copies linked with the contact `id` are kept, the copy itself left out; none where it isn't linked. */
export const linkedWith = (id: string): Where[] => links().find((l) => l.members.some((m) => m.id === id))?.members.filter((m) => m.id !== id).map((m) => m.place) ?? []

/** Stops keeping the contact `id` in sync with its copies; each stays as it is, and they aren't offered as duplicates again. */
export function unlink(id: string) {
  const found = links().find((l) => l.members.some((m) => m.id === id))
  if (!found) return null
  keep(links().filter((l) => l !== found))
  return found.members.map((m) => m.id)
}

let running: Promise<void> | null = null

/** Compares the linked copies with how they were last read, and makes what changed in one to the others. */
export function syncLinks(records?: ContactRecord[]) {
  running ??= compare(records).finally(() => (running = null))
  return running
}

/** Whether a copy changed since it was last read. */
const changedSince = (m: Member, r: ContactRecord | undefined) => Boolean(r && m.seen && m.seen.fingerprint !== fingerprint(r))

async function compare(given?: ContactRecord[]) {
  if (!links().length) return
  let records = given ?? (await savedRecords())
  // Where one copy changed, the others are read again before it is made to them: what was read of them may be minutes
  // old, and a change made to them since would be written over.
  const known = new Map(records.map((r) => [r.id, r]))
  const stale = links().filter((l) => l.members.some((m) => changedSince(m, known.get(m.id))))
  if (stale.length) {
    await readAgain(stale.flatMap((l) => l.members.map((m) => m.place)))
    records = await savedRecords()
  }
  const byId = new Map(records.map((r) => [r.id, r]))
  // A link whose copies are being written is compared once they are, and read again.
  const writing = new Set(waitingOf('edit').map((a) => a.link).filter(Boolean))
  const updated = new Map<string, Link>()
  let wrote = false
  for (const l of links()) {
    if (writing.has(l.id)) continue
    const here = l.members.flatMap((m) => (byId.has(m.id) ? [{ m, r: byId.get(m.id) as ContactRecord }] : []))
    const edits: { r: ContactRecord; edits: Edits }[] = here.flatMap(({ m, r }) => {
      if (!m.seen || !changedSince(m, r)) return []
      const e = editsOf(m.seen.content, contentOf(r), r.updated ?? null)
      return unchanged(e) ? [] : [{ r, edits: e }]
    })
    const written = new Set<string>()
    if (edits.length) {
      // Each copy is given every copy's edits, its own among them, so where two gave one field anew the later wins in all.
      const all = edits.map((e) => e.edits)
      const from = edits.find((e) => e.edits.photo)?.r
      let picture: Awaited<ReturnType<typeof contactPicture>> | undefined
      for (const { r } of here) {
        const next = applied(contentOf(r), all)
        if (fingerprint(next) === fingerprint(r)) continue
        if (next.photo && !r.photo && from && picture === undefined) picture = await contactPicture(from.place).catch(() => null)
        try {
          await mayChange(r.place, { addresses: next.addresses, details: next.details })
        } catch (error) {
          say(t('Could not keep {name} in sync in {place}: {error}', { name: next.name || r.name, place: nameOf(r.place), error: (error as Error).message }))
          continue
        }
        const { name, organization, title, addresses, details } = next
        wait({ kind: 'edit', link: l.id, line: lineOf(r.place), place: r.place, address: r.addresses[0] ?? addresses[0] ?? '', name, organization: organization ?? '', title: title ?? '', addresses, details, ...(next.photo && !r.photo && picture && { picture }), was: contentOf(r), at: new Date().toISOString() })
        written.add(r.id)
        wrote = true
      }
      log.info('contacts: kept linked copies in sync', { changed: edits.length, written: written.size })
    }
    updated.set(l.id, {
      ...l,
      members: l.members
        .map((m) => {
          const r = byId.get(m.id)
          if (!r) return { ...m, missing: m.missing + 1 }
          return { ...m, missing: 0, seen: written.has(m.id) ? null : { fingerprint: fingerprint(r), content: contentOf(r) } }
        })
        .filter((m) => m.missing < GONE),
    })
  }
  // Links made or undone meanwhile, by a merge, are kept as they are.
  const now = links()
  keep(now.map((l) => updated.get(l.id) ?? l))
  if (wrote) told()
}

/** Has the accounts and address books `places` are in asked again for what changed, so the next read is fresh. */
async function readAgain(places: Where[]) {
  for (const account of new Set(places.flatMap((p) => p.account ?? []))) readSoon(account)
  await Promise.all([...new Set(places.flatMap((p) => p.book ?? []))].map((book) => addressBooks.refresh(book).catch(() => {})))
}

/** Compares the linked copies every few minutes, and once now. */
export function start() {
  const tick = () => void syncLinks().catch((error) => log.warn('contacts: could not keep linked copies in sync', { error }))
  setInterval(tick, EVERY).unref()
  tick()
}

import { randomUUID } from 'node:crypto'
import * as log from '../log.ts'
import * as scheduler from '../scheduler.ts'
import { storedSetting, updateSettings } from '../settings.ts'
import { applied, contentOf, editsOf, fingerprint, recordId, unchanged } from './duplicates.ts'
import type { Content, Edits } from './duplicates.ts'
import type { ContactRecord, Where } from '../api/people.ts'
import { readSoon, savedRecords } from './saved.ts'
import * as addressBooks from './addressbooks.ts'
import { contactPicture, lineOf, mayChange, placeName } from './save-contact.ts'
import { say, told, wait, waitingOf } from './writing.ts'
import { t } from '../text/words.ts'
import { mayRead } from '../onScreen.ts'
import { MINUTE_MS } from '../text/dates.ts'

const COMPARE_EVERY = MINUTE_MS
const MISSING_READS_BEFORE_DELETED = 3

type Member = { id: string; place: Where; seen: { fingerprint: string; content: Content } | null; missing: number }
export type Link = { id: string; members: Member[] }

export const contactLinks = () => storedSetting<Link[]>('contactLinks') ?? []
export const saveLinks = (list: Link[]) => updateSettings({ contactLinks: list.filter((l) => l.members.length > 1) })

export function link(places: Where[]) {
  const ids = new Set(places.map(recordId))
  const joined = contactLinks().filter((l) => l.members.some((m) => ids.has(m.id)))
  const members = [...joined.flatMap((l) => l.members).filter((m) => !ids.has(m.id)), ...places.map((place) => ({ id: recordId(place), place, seen: null, missing: 0 }))]
  const id = randomUUID()
  saveLinks([...contactLinks().filter((l) => !joined.includes(l)), { id, members }])
  return id
}

export const linked = (records: ContactRecord[]) => contactLinks().some((l) => records.every((r) => l.members.some((m) => m.id === r.id)))

export const linkedWith = (id: string): Where[] => contactLinks().find((l) => l.members.some((m) => m.id === id))?.members.filter((m) => m.id !== id).map((m) => m.place) ?? []

export function unlink(id: string) {
  const found = contactLinks().find((l) => l.members.some((m) => m.id === id))
  if (!found) return null
  saveLinks(contactLinks().filter((l) => l !== found))
  return found.members.map((m) => m.id)
}

let running: Promise<void> | null = null

export function syncLinks(records?: ContactRecord[]) {
  running ??= compare(records).finally(() => (running = null))
  return running
}

const changedSince = (m: Member, r: ContactRecord | undefined) => Boolean(r && m.seen && m.seen.fingerprint !== fingerprint(r))

async function compare(given?: ContactRecord[]) {
  if (!contactLinks().length) return
  let records = given ?? (await savedRecords())
  const known = new Map(records.map((r) => [r.id, r]))
  const stale = contactLinks().filter((l) => l.members.some((m) => changedSince(m, known.get(m.id))))
  if (stale.length) {
    await readAgain(stale.flatMap((l) => l.members.map((m) => m.place)))
    records = await savedRecords()
  }
  const byId = new Map(records.map((r) => [r.id, r]))
  const writing = new Set(waitingOf('edit').map((a) => a.link).filter(Boolean))
  const updated = new Map<string, Link>()
  let wrote = false
  for (const l of contactLinks()) {
    if (writing.has(l.id)) continue
    const here = l.members.flatMap((m) => (byId.has(m.id) ? [{ m, r: byId.get(m.id) as ContactRecord }] : []))
    const edits: { r: ContactRecord; edits: Edits }[] = here.flatMap(({ m, r }) => {
      if (!m.seen || !changedSince(m, r)) return []
      const e = editsOf(m.seen.content, contentOf(r), r.updated ?? null)
      return unchanged(e) ? [] : [{ r, edits: e }]
    })
    const written = new Set<string>()
    if (edits.length) {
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
          say(t('Couldn’t keep {name} in sync in {place}: {error}', { name: next.name || r.name, place: placeName(r.place), error: (error as Error).message }))
          continue
        }
        const { name, organization, title, addresses, labels, details } = next
        wait({ kind: 'edit', link: l.id, line: lineOf(r.place), place: r.place, address: r.addresses[0] ?? addresses[0] ?? '', name, organization: organization ?? '', title: title ?? '', addresses, labels, details, ...(next.photo && !r.photo && picture && { picture }), was: contentOf(r), at: new Date().toISOString() })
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
        .filter((m) => m.missing < MISSING_READS_BEFORE_DELETED),
    })
  }
  const now = contactLinks()
  saveLinks(now.map((l) => updated.get(l.id) ?? l))
  if (wrote) told()
}

async function readAgain(places: Where[]) {
  for (const account of new Set(places.flatMap((p) => p.account ?? []))) readSoon(account)
  await Promise.all([...new Set(places.flatMap((p) => p.book ?? []))].map((book) => addressBooks.refresh(book).catch(() => {})))
}

export function start() {
  const tick = () => void syncLinks().catch((error) => log.warn('contacts: could not keep linked copies in sync', { error }))
  scheduler.every(COMPARE_EVERY, () => mayRead('contact links') && tick())
  tick()
}

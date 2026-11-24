import type { FetchMessageObject as Fetched, ImapFlow } from 'imapflow'
import type { Account } from '../accounts/accounts.ts'
import * as cache from './cache.ts'
import * as cacheGmail from './cacheGmail.ts'
import * as finding from './finding.ts'
import * as mailMessages from './messages.ts'
import { keptSince, originalsSince } from './mailKeptSince.ts'
import { byUid, eachKept } from './syncFailSafeFetch.ts'
import type { Run } from './syncConnection.ts'
import { headOf } from '../text/mime.ts'

const BODIES = 500 // plain texts per folder sync; a folder with more goes to the back of the queue for the rest
const FILES = 500 // messages per folder sync whose attachment names are fetched (from BODYSTRUCTURE)
const ZONES = 2000 // messages per folder sync whose Date header is fetched for the sender's UTC offset, like plain texts
const MEETINGS = 2000 // previously cached messages per folder sync whose structure is fetched to tell if they concern a meeting
const HTMLS = 200 // HTML parts per folder sync, like plain texts
const IMAGES = 100 // messages per folder sync whose images are fetched, like HTML; each needs its own fetch
const IMAGES_TOTAL = 200 * 1024 * 1024 // maximum total size of stored images; past it no more are fetched
const SOURCES = 200 // messages per folder sync stored as raw source, like HTML
const SOURCES_TOTAL = 5 * 1024 * 1024 * 1024 // maximum total gzipped size of stored sources; past it no more are fetched

let originalsKept: (account: Account, path: string, uids: number[]) => void = () => {}

/** Has `kept(account, path, uids)` called with the messages whose source a sync has just stored. */
export const onOriginals = (kept: typeof originalsKept) => void (originalsKept = kept)

/**
 * What a sync fetches of messages besides their headers, in this order: what lacks it, newest first, `round` at a time
 * and up to `most` per folder sync (a folder with more goes to the back of the queue for the rest), while `room` allows.
 */
type Piece<W = unknown> = {
  most: number
  round: number
  room?(): boolean
  wanting(accountId: string, path: string, limit: number): W[]
  keep(run: Run, wanting: W[]): Promise<void>
}
const piece = <W>(kept: Piece<W>): Piece => kept

const PIECES = {
  // Gmail's IDs, for messages cached before they were stored, all of a folder in one sync since they are small; '' where the host has none.
  ids: piece({
    most: Infinity,
    round: 5000,
    wanting: cacheGmail.wantingEmailIds,
    keep: (run, uids) => eachKept(run, uids, byUid({ uid: true, emailId: true }), (m) => m.emailId ?? '', '', (ids) => cacheGmail.putEmailIds(run.account.id, run.path, ids)),
  }),
  // The newest mail as it came, so it opens fully offline, with the text, HTML, images and attachment names it holds,
  // which the pieces below then find stored; a message too large to store gets them fetched one by one instead.
  sources: piece({
    most: SOURCES,
    round: 50,
    room: () => originalsSince() != null && cache.sourceBytes() < SOURCES_TOTAL,
    wanting: (accountId, path, limit) => cache.wantingSources(accountId, path, originalsSince()!, limit),
    keep: (run, uids) => {
      const { account, path } = run
      const whole = async (m: Parameters<typeof mailMessages.piecesOf>[0]) => ({ source: m.source, ...(await mailMessages.piecesOf(m)) })
      return eachKept(run, uids, mailMessages.sourcesOf, whole, null, (kept) => {
        cache.putSources(account.id, path, new Map([...kept].map(([uid, m]) => [uid, m?.source ?? null])))
        const of = <P extends 'body' | 'headers' | 'html' | 'images' | 'files'>(piece: P) => new Map([...kept].flatMap(([uid, m]): [number, NonNullable<typeof m>[P]][] => (m ? [[uid, m[piece]]] : [])))
        cache.putBodies(account.id, path, of('body'))
        cache.putHeaders(account.id, path, of('headers'))
        cache.putHtml(account.id, path, of('html'))
        cache.putImages(account.id, path, of('images'))
        cache.putFiles(account.id, path, of('files'))
        originalsKept(account, path, [...kept].flatMap(([uid, m]) => (m?.source ? [uid] : [])))
      })
    },
  }),
  bodies: piece({
    most: BODIES,
    round: 100,
    wanting: (accountId, path, limit) => cache.wantingBodies(accountId, path, keptSince(), limit),
    keep: (run, uids) => {
      const read = async (m: Fetched) => ({ body: (await mailMessages.bodyText(m)).slice(0, mailMessages.BODY_MOST), headers: headOf(m.headers?.toString() ?? '') })
      return eachKept(run, uids, byUid(finding.BODY), read, { body: '', headers: '' }, (kept) => {
        cache.putBodies(run.account.id, run.path, new Map([...kept].map(([uid, m]) => [uid, m.body])))
        cache.putHeaders(run.account.id, run.path, new Map([...kept].map(([uid, m]) => [uid, m.headers])))
      })
    },
  }),
  html: piece({
    most: HTMLS,
    round: 100,
    wanting: (accountId, path, limit) => cache.wantingHtml(accountId, path, keptSince(), limit),
    keep: (run, uids) => eachKept(run, uids, mailMessages.htmlOf, (html) => html, '', (html) => cache.putHtml(run.account.id, run.path, html)),
  }),
  // The images recent HTML shows from the message's own parts, which it is looked for in.
  images: piece({
    most: IMAGES,
    round: 50,
    room: () => cache.imageBytes() < IMAGES_TOTAL,
    wanting: (accountId, path, limit) => cache.wantingImages(accountId, path, keptSince(), limit),
    keep: (run, wanting) => {
      const of = new Map(wanting.map((w) => [w.uid, w]))
      const fetch = (client: ImapFlow, uids: number[]) => mailMessages.imagesOf(client, uids.map((uid) => of.get(uid)!))
      return eachKept(run, [...of.keys()], fetch, (images) => images, [], (images) => cache.putImages(run.account.id, run.path, images))
    },
  }),
  files: piece({
    most: FILES,
    round: 100,
    wanting: cache.wantingFiles,
    keep: (run, uids) => eachKept(run, uids, byUid({ uid: true, bodyStructure: true }), (m) => mailMessages.filesIn(m.bodyStructure), [], (files) => cache.putFiles(run.account.id, run.path, files)),
  }),
  // The sender's offset from UTC, from the Date header, for recent mail cached before it was stored.
  zones: piece({
    most: ZONES,
    round: 1000,
    wanting: (accountId, path, limit) => cache.wantingZones(accountId, path, keptSince(), limit),
    keep: (run, uids) => eachKept(run, uids, byUid({ uid: true, headers: ['date'] }), (m) => mailMessages.zoneIn(m.headers?.toString() ?? ''), '', (zones) => cache.putZones(run.account.id, run.path, zones)),
  }),
  // Whether mail cached before that was stored concerns a meeting, from its structure.
  meetings: piece({
    most: MEETINGS,
    round: 1000,
    wanting: cache.wantingMeetings,
    keep: (run, uids) => eachKept(run, uids, byUid({ uid: true, bodyStructure: true, headers: ['content-class'] }), mailMessages.aboutMeeting, false, (meetings) => cache.putMeetings(run.account.id, run.path, meetings)),
  }),
}

const roomFor = (piece: Piece) => piece.room?.() ?? true

/** Whether any message of the folder lacks a piece there is room for. */
export const wantingAny = ({ account, path }: Run) => Object.values(PIECES).some((piece) => roomFor(piece) && piece.wanting(account.id, path, 1).length > 0)

/**
 * Fetches and keeps what the folder's messages lack, piece by piece. On Gmail the IDs come first: messages other
 * folders already have share what is kept of them rather than fetch it again. Returns of how many messages each piece
 * was kept, and whether one stopped at its `most` with more left.
 */
export async function backfill(run: Run) {
  const done: Partial<Record<keyof typeof PIECES, number>> = {}
  for (const [name, piece] of Object.entries(PIECES) as [keyof typeof PIECES, Piece][]) done[name] = await backfillPiece(run, piece)
  const more = Object.entries(PIECES).some(([name, piece]) => done[name as keyof typeof PIECES] === piece.most)
  return { done, more }
}

async function backfillPiece(run: Run, piece: Piece) {
  let done = 0
  while (done < piece.most && roomFor(piece)) {
    const wanting = piece.wanting(run.account.id, run.path, Math.min(piece.round, piece.most - done))
    if (!wanting.length) break
    await piece.keep(run, wanting)
    done += wanting.length
  }
  return done
}

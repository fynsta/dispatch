import type { ImapFlow } from 'imapflow'
import type { Account } from '../accounts/accounts.ts'
import * as cache from './cache.ts'
import * as cacheSources from './cacheSources.ts'
import * as cacheImages from './cacheImages.ts'
import * as cacheGmail from './cacheGmail.ts'
import * as finding from './finding.ts'
import * as mailMessages from './messages.ts'
import { keptSince, originalsSince } from './mailKeptSince.ts'
import { byUid, eachKept } from './syncFailSafeFetch.ts'
import { CalendarMail } from './invitations.ts'
import type { Run } from './syncConnection.ts'

const BODIES = 500
const FILES = 500
const ZONES = 2000
const MEETINGS = 2000
const INVITES = 500
const HTMLS = 200
const IMAGES = 100
const IMAGES_TOTAL = 200 * 1024 * 1024
const SOURCES = 200
const SOURCES_TOTAL = 5 * 1024 * 1024 * 1024

let originalsKept: (account: Account, path: string, uids: number[]) => void = () => {}

export const onOriginals = (kept: typeof originalsKept) => void (originalsKept = kept)

type Piece<W = unknown> = {
  most: number
  round: number
  room?(): boolean
  wanting(accountId: string, path: string, limit: number): W[]
  keep(run: Run, wanting: W[]): Promise<void>
}
const piece = <W>(kept: Piece<W>): Piece => kept

const PIECES = {
  ids: piece({
    most: Infinity,
    round: 5000,
    wanting: cacheGmail.wantingEmailIds,
    keep: (run, uids) => eachKept(run, uids, byUid({ uid: true, emailId: true }), (m) => m.emailId ?? '', '', (ids) => cacheGmail.putEmailIds(run.account.id, run.path, ids)),
  }),
  sources: piece({
    most: SOURCES,
    round: 50,
    room: () => originalsSince() != null && cacheSources.sourceBytes() < SOURCES_TOTAL,
    wanting: (accountId, path, limit) => cacheSources.wantingSources(accountId, path, originalsSince()!, limit),
    keep: (run, uids) => {
      const { account, path } = run
      const whole = async (m: Parameters<typeof mailMessages.piecesOf>[0]) => ({ source: m.source, ...(await mailMessages.piecesOf(m)) })
      return eachKept(run, uids, mailMessages.sourcesOf, whole, null, (kept) => {
        cacheSources.putSources(account.id, path, new Map([...kept].map(([uid, m]) => [uid, m?.source ?? null])))
        const of = <P extends 'body' | 'headers' | 'html' | 'images' | 'files'>(piece: P) => new Map([...kept].flatMap(([uid, m]): [number, NonNullable<typeof m>[P]][] => (m ? [[uid, m[piece]]] : [])))
        cache.putBodies(account.id, path, of('body'))
        cache.putHeaders(account.id, path, of('headers'))
        cache.putHtml(account, path, of('html'))
        cacheImages.putImages(account.id, path, of('images'))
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
      return eachKept(run, uids, byUid(finding.BODY), mailMessages.textAndHead, { body: '', headers: '' }, (kept) => {
        cache.putBodies(run.account.id, run.path, new Map([...kept].map(([uid, m]) => [uid, m.body])))
        cache.putHeaders(run.account.id, run.path, new Map([...kept].map(([uid, m]) => [uid, m.headers])))
      })
    },
  }),
  html: piece({
    most: HTMLS,
    round: 100,
    wanting: (accountId, path, limit) => cache.wantingHtml(accountId, path, keptSince(), limit),
    keep: (run, uids) => eachKept(run, uids, mailMessages.htmlOf, (html) => html, '', (html) => cache.putHtml(run.account, run.path, html)),
  }),
  images: piece({
    most: IMAGES,
    round: 50,
    room: () => cacheImages.imageBytes() < IMAGES_TOTAL,
    wanting: (accountId, path, limit) => cacheImages.wantingImages(accountId, path, keptSince(), limit),
    keep: (run, wanting) => {
      const of = new Map(wanting.map((w) => [w.uid, w]))
      const fetch = (client: ImapFlow, uids: number[]) => mailMessages.imagesOf(client, uids.map((uid) => of.get(uid)!))
      return eachKept(run, [...of.keys()], fetch, (images) => images, [], (images) => cacheImages.putImages(run.account.id, run.path, images))
    },
  }),
  files: piece({
    most: FILES,
    round: 100,
    wanting: cache.wantingFiles,
    keep: (run, uids) => eachKept(run, uids, byUid({ uid: true, bodyStructure: true }), (m) => mailMessages.filesIn(m.bodyStructure), [], (files) => cache.putFiles(run.account.id, run.path, files)),
  }),
  zones: piece({
    most: ZONES,
    round: 1000,
    wanting: (accountId, path, limit) => cache.wantingZones(accountId, path, keptSince(), limit),
    keep: (run, uids) => eachKept(run, uids, byUid({ uid: true, headers: ['date'] }), (m) => mailMessages.zoneIn(m.headers?.toString() ?? ''), '', (zones) => cache.putZones(run.account.id, run.path, zones)),
  }),
  meetings: piece({
    most: MEETINGS,
    round: 1000,
    wanting: cache.wantingMeetings,
    keep: (run, uids) => eachKept(run, uids, byUid({ uid: true, bodyStructure: true, headers: ['content-class'] }), mailMessages.aboutMeeting, false, (meetings) => cache.putMeetings(run.account.id, run.path, meetings)),
  }),
  invites: piece({
    most: INVITES,
    round: 50,
    wanting: cache.wantingInvites,
    keep: (run, uids) => {
      const kept = async ({ source }: { source: Buffer }) => new CalendarMail(run.account, await mailMessages.parse(source)).keep()
      return eachKept(run, uids, mailMessages.sourcesOf, kept, false, (read) => cache.putInvitesRead(run.account.id, run.path, new Map([...read].filter(([, done]) => done))))
    },
  }),
}

const roomFor = (piece: Piece) => piece.room?.() ?? true

export const wantingAny = ({ account, path }: Run) => Object.values(PIECES).some((piece) => roomFor(piece) && piece.wanting(account.id, path, 1).length > 0)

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

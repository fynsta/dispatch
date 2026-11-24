import { settings } from '../settings.ts'
import * as cache from './cache.ts'
import { DAY_MS } from '../text/dates.ts'

const KEPT_DAYS = 365 // how far back text and HTML are kept unless Settings → Advanced says otherwise
const ORIGINALS_DAYS = 90 // how far back raw sources are kept unless Settings → Advanced says otherwise

/** The cutoff from which text, HTML and inline images are stored: Settings → Advanced's days (0 for all), else KEPT_DAYS. */
export function keptSince(now = Date.now()) {
  const kept = Number(settings().keepMail ?? KEPT_DAYS)
  const days = Number.isFinite(kept) && kept >= 0 ? kept : KEPT_DAYS
  // A day count reaching back before any possible date keeps everything.
  const since = new Date(days > 0 ? now - days * DAY_MS : 0)
  return (Number.isNaN(since.getTime()) ? new Date(0) : since).toISOString()
}

/** Deletes stored text, HTML and images older than the Settings → Advanced cutoff, e.g. after the period was shortened. */
export const trimMail = () => cache.dropOld(keptSince())

/**
 * The cutoff from which raw sources are stored so mail opens fully offline, attachments included: Settings →
 * Advanced's days, else ORIGINALS_DAYS, and no further back than text and HTML are kept (they are derived from the
 * source). Null when the setting is 0 (keep none).
 */
export function originalsSince(now = Date.now()) {
  const days = Number(settings().keepOriginals ?? ORIGINALS_DAYS)
  if (days === 0) return null
  const since = new Date(now - (Number.isFinite(days) && days > 0 ? days : ORIGINALS_DAYS) * DAY_MS).toISOString()
  const kept = keptSince(now)
  return since > kept ? since : kept
}

/** Deletes stored raw sources older than the Settings → Advanced cutoff, or all of them when none are kept. */
export const trimOriginals = () => cache.dropOldSources(originalsSince() ?? new Date(8.64e15).toISOString())

/** The cutoff from which plain text is cached for search; words in older mail are found by asking the server. */
export function textSince(now = new Date()) {
  const since = new Date(keptSince(now.getTime()))
  return `${since.getFullYear()}/${since.getMonth() + 1}/${since.getDate()}`
}

import { settings } from '../settings.ts'
import * as log from '../log.ts'
import { dropOld } from './cache.ts'
import { dropOldSources } from './cacheSources.ts'
import { DAY_MS } from '../text/dates.ts'

export function keptSince(now = Date.now()) {
  const days = settings().keepMail
  const since = new Date(days > 0 ? now - days * DAY_MS : 0)
  return (Number.isNaN(since.getTime()) ? new Date(0) : since).toISOString()
}

export function originalsSince(now = Date.now()) {
  const days = settings().keepOriginals
  if (days === 0) return null
  const since = new Date(now - days * DAY_MS).toISOString()
  const kept = keptSince(now)
  return since > kept ? since : kept
}

const END_OF_TIME = new Date(8.64e15).toISOString()

export function trimMail() {
  try {
    dropOld(keptSince())
    dropOldSources(originalsSince() ?? END_OF_TIME)
  } catch (error) {
    log.warn('cache: could not let go of old mail', { error })
  }
}

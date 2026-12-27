import { settings } from '../settings.ts'
import * as log from '../log.ts'
import * as cache from './cache.ts'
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
    cache.dropOld(keptSince())
    cache.dropOldSources(originalsSince() ?? END_OF_TIME)
  } catch (error) {
    log.warn('cache: could not let go of old mail', { error })
  }
}

function before(date: string) {
  const since = new Date(date)
  return `before:${since.getFullYear()}/${since.getMonth() + 1}/${since.getDate()}`
}

export const beforeText = () => before(keptSince())

export function beforeTextOrFiles() {
  const originals = originalsSince()
  return `{${beforeText()} ${originals ? `(has:attachment ${before(originals)})` : 'has:attachment'}}`
}

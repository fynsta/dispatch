import { settings } from '../settings.ts'
import * as cache from './cache.ts'
import { DAY_MS } from '../text/dates.ts'

export function keptSince(now = Date.now()) {
  const days = settings().keepMail
  const since = new Date(days > 0 ? now - days * DAY_MS : 0)
  return (Number.isNaN(since.getTime()) ? new Date(0) : since).toISOString()
}

export const trimMail = () => cache.dropOld(keptSince())

export function originalsSince(now = Date.now()) {
  const days = settings().keepOriginals
  if (days === 0) return null
  const since = new Date(now - days * DAY_MS).toISOString()
  const kept = keptSince(now)
  return since > kept ? since : kept
}

export const trimOriginals = () => cache.dropOldSources(originalsSince() ?? new Date(8.64e15).toISOString())

export function textSince(now = new Date()) {
  const since = new Date(keptSince(now.getTime()))
  return `${since.getFullYear()}/${since.getMonth() + 1}/${since.getDate()}`
}

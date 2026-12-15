import { showsArrival } from './mail/splits.ts'
import type { View } from './api/mail.ts'
import { MINUTE_MS } from './text/dates.ts'

const QUIET_AFTER = 5 * MINUTE_MS
const QUIET_EVERY = 30 * MINUTE_MS

let hiddenSince: number | null = null
const lastRead: Map<string, number> = new Map()
const catchingUp: Map<string, () => unknown> = new Map()

const quiet = () => hiddenSince !== null && Date.now() - hiddenSince >= QUIET_AFTER

export function windowsShown(shown: boolean) {
  if (!shown) return void (hiddenSince ??= Date.now())
  const wasQuiet = quiet()
  hiddenSince = null
  if (wasQuiet) for (const round of catchingUp.values()) round()
}

export function mayRead(area: string) {
  if (quiet() && Date.now() - (lastRead.get(area) ?? 0) < QUIET_EVERY) return false
  lastRead.set(area, Date.now())
  return true
}

let frontList: View | null = null

export const listShown = (view: View | null) => void (frontList = view)

export const arrivalOnScreen = (accountId: string, split?: string) => Boolean(frontList && showsArrival(frontList, accountId, split))

export const whenShownAgain =(area: string, round: () => unknown) => void catchingUp.set(area, round)

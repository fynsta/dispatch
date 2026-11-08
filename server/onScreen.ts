// Whether a window of Dispatch is on screen, as the desktop app tells. Once none has been for a while, the loops that
// only keep the copy current (mail folders, calendars, tasks, feeds, contacts) read at most every half hour, and catch
// up as soon as a window shows again. What the user changed still goes to the servers at once, and the inbox still
// hears of new mail as it comes. Without a desktop app, as on a server of its own, everything keeps its pace.

const QUIET_AFTER = 5 * 60_000
const QUIET_EVERY = 30 * 60_000

let hiddenSince: number | null = null
const lastRead: Map<string, number> = new Map() // area → when it last read
const catchingUp: Map<string, () => unknown> = new Map() // area → its round

const quiet = () => hiddenSince !== null && Date.now() - hiddenSince >= QUIET_AFTER

/** Tells whether any window is on screen; one showing after none has for a while has every area catch up. */
export function windowsShown(shown: boolean) {
  if (!shown) return void (hiddenSince ??= Date.now())
  const wasQuiet = quiet()
  hiddenSince = null
  if (wasQuiet) for (const round of catchingUp.values()) round()
}

/** Whether `area` may read now: always while a window shows or did a few minutes ago, else once every half hour. */
export function mayRead(area: string) {
  if (quiet() && Date.now() - (lastRead.get(area) ?? 0) < QUIET_EVERY) return false
  lastRead.set(area, Date.now())
  return true
}

/** Runs `round` when a window shows after none has for a while. */
export const whenShownAgain = (area: string, round: () => unknown) => void catchingUp.set(area, round)

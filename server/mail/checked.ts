import * as log from '../log.ts'

/** The result of a safety check on a message, or `none` if the check itself fails, so a message crafted to break it still opens. */
export function checked<T, N>(what: string, check: () => T, none: N): T | N {
  try {
    return check()
  } catch (error) {
    log.warn(`message: could not check ${what}`, { error })
    return none
  }
}

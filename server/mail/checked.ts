import * as log from '../log.ts'

export function checked<T, N>(what: string, check: () => T, none: N): T | N {
  try {
    return check()
  } catch (error) {
    log.warn(`message: could not check ${what}`, { error })
    return none
  }
}

/**
 * What an area says to the rest of Dispatch (windows told of a change, notices shown), `defaults` until startServer
 * gives them: `hooks`, changed in place, and `onWrite(given)`, which sets those given.
 */
export function hookable<H extends object>(defaults: H) {
  const said = { ...defaults }
  return { hooks: said, onWrite: (given: Partial<H>) => void Object.assign(said, given) }
}

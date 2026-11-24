export function hookable<H extends object>(defaults: H) {
  const said = { ...defaults }
  return { hooks: said, onWrite: (given: Partial<H>) => void Object.assign(said, given) }
}

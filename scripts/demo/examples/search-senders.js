async ({ sleep, $, press, typeIn, until, shot }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.search-saved [role=option]')].map((o) => `${o.getAttribute('aria-selected') === 'true' ? '> ' : ''}${o.textContent.trim()}`)

  await until('the inbox', () => $('.rows [role=option]'))
  await press('/', () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true })))
  await typeIn($('.search-field input'), 'harbour air')
  await until('a sender among the results', () => rows().some((r) => r.includes('Harbour Air Flight Info')))
  await sleep(800)
  seen.push(rows())
  await shot('search-senders')
  return seen
}

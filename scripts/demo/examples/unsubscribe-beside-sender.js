// Mail that came through a list says Unsubscribe beside its sender, as in Gmail, not in the toolbar; mail from a person doesn't.
async ({ sleep, $, say, click, row, press, keydown }) => {
  const seen = []
  const link = () => $('.reader .reader-who .unsubscribe')
  const inToolbar = () => [...document.querySelectorAll('header.top button')].some((b) => /Unsubscribe/.test(b.getAttribute('aria-label') ?? b.textContent))

  for (let i = 0; i < 80 && !(row(/Team offsite/) && row(/Autumn sale/)); i++) await sleep(250)
  seen.push(`rows: ${[...document.querySelectorAll('.list-row')].map((r) => r.textContent.slice(0, 40)).join(' | ')}`)
  await sleep(1500)
  await click(row(/Team offsite/))
  for (let i = 0; i < 40 && !$('.reader .reader-who'); i++) await sleep(250)
  await sleep(1000)
  seen.push(`Lena: link ${link() ? 'shown' : 'none'}, toolbar ${inToolbar() ? 'has it' : 'has none'}`)
  await say('Mail from a person offers no Unsubscribe')
  await press('K', () => keydown(document.body, 'k'))
  for (let i = 0; i < 40 && !link(); i++) await sleep(250)
  await sleep(800)
  seen.push(`Shop News: link ${link() ? `"${link().textContent.trim()}" after ${link().previousElementSibling?.textContent}` : 'none'}, toolbar ${inToolbar() ? 'has it' : 'has none'}`)
  await say('Mail from a list says Unsubscribe beside its sender, as in Gmail')
  await click(link())
  for (let i = 0; i < 40 && !/Unsubscribed/.test($('.toast')?.textContent ?? ''); i++) await sleep(250)
  seen.push(`toast: ${$('.toast')?.textContent.trim()}`)
  await say('One click unsubscribes and marks it done', 2200)
  return seen
}

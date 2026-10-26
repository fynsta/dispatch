// Sending asks first when a recipient is an address nobody reads, and Remove it takes it out.
async ({ sleep, $, say, press, keydown, keyHere, click, button, row, top, typeIn }) => {
  const seen = []
  const asked = () => $('.ask')?.textContent.trim() ?? 'nothing'
  const to = () => [...document.querySelectorAll('.composer .recipient')].map((c) => c.getAttribute('title')).join(', ')
  const open = () => ($('.composer') ? 'composer open' : 'composer closed')
  const send = () => keyHere('Enter', { metaKey: true })

  await say('Replying all to a shop’s no-reply mail', 1800)
  await click(row(/Your order has shipped/))
  await sleep(1000)
  await press('A', () => keydown(document.body, 'a'))
  await sleep(900)
  await typeIn(top(), 'Hi Jonas, the bike arrives Thursday!', 40)
  seen.push(`recipients: ${to()}`)
  await press('⌘↵', send)
  seen.push(`asked: ${asked()}`)
  await say('Sending asks first: nobody reads that address', 2600)
  await click(button(/Remove it/))
  await sleep(600)
  seen.push(`after Remove it: ${to()}; asked: ${asked()}`)
  await say('Remove it leaves the others', 2000)
  await press('⌘↵', send)
  seen.push(`after ⌘↵: ${open()}`)
  // Sending waits five seconds, in which Z takes it back.
  await sleep(6500)
  await say('')
  return seen
}

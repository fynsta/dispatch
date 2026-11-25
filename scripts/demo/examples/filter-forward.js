async ({ sleep, until, $, say, typeIn, click, button, palette }) => {
  const seen = []
  const labelled = (text) => [...document.querySelectorAll('.sheet label')].find((l) => l.querySelector('span')?.textContent === text)?.querySelector('input, select')
  const choose = (select, value) => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }

  await say('Forward boarding passes to another address', 2000)
  await palette('New filter')
  const subject = await until('the subject field', () => labelled('Subject has'))
  await typeIn(subject, 'boarding pass')
  await sleep(400)
  const forward = await until('the forward field', () => labelled('Forward it to'))
  seen.push(`forward to: ${[...forward.options].map((o) => o.textContent).join(' | ')}`)
  await say('Gmail forwards to the addresses confirmed in its settings', 2400)
  await click(forward)
  choose(forward, 'mila.phone@example.com')
  await sleep(800)
  await click(button(/^Add filter$/))
  await sleep(1500)

  await palette('Filters')
  await until('the filter list', () => $('.sheet .filters li'))
  await sleep(600)
  seen.push(`filters: ${[...document.querySelectorAll('.sheet .filters li > span')].map((s) => s.textContent).join(' | ')}`)
  await say('Gmail forwards them from now on, while the mail stays in the inbox', 2600)
  return seen
}

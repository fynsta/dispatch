// Stills of the person panel: beside the list, beside an open conversation, and in German.
async ({ sleep, until, $, press, keydown, click, shot }) => {
  const seen = []
  const shown = () => $('aside.person h2')?.textContent ?? 'nobody'
  const key = (label, k = label.toLowerCase()) => press(label, () => keydown(document.body, k))
  await until('the list', () => $('.list-row'), 10000).catch(() => null)
  await until('the person panel', () => $('aside.person .person-facts, aside.person .numbers'), 10000).catch(() => null)
  await sleep(1200)
  seen.push(`list: ${shown()}`)
  await shot('person-list')
  for (let i = 0; i < 6 && !/Kenji/.test(shown()); i++) (await key('J'), await sleep(900))
  await key('↵', 'Enter')
  await sleep(2000)
  seen.push(`open: ${shown()}, ${$('aside.person')?.innerText.replace(/\s+/g, ' ')}`)
  await shot('person-open')
  // And in German, whose words are longer.
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(800)
  await click([...document.querySelectorAll('[role=radio]')].find((r) => r.textContent === 'Deutsch'))
  await sleep(800)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(1500)
  seen.push(`German: ${$('aside.person')?.innerText.replace(/\s+/g, ' ').slice(0, 200)}`)
  await shot('person-german')
  return seen
}

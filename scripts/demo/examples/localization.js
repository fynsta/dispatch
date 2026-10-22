// Settings → General shows Dispatch in German: the sidebar, Settings, the list, the reader, the composer and the
// palette. Exchange's own folders, which a German mailbox names Unterhaltungsverlauf, Synchronisierungsprobleme and
// Postausgang, show in the language Dispatch shows, in English before and in German after.
async ({ sleep, $, say, press, keydown, click, row }) => {
  const seen = []
  const sidebar = () => [...document.querySelectorAll('.sidebar .item .name')].map((n) => n.textContent).join(' | ')
  const radio = (text) => [...document.querySelectorAll('[role=radio]')].find((r) => r.textContent === text)
  const buttons = (scope) => [...document.querySelectorAll(`${scope} button`)].map((b) => b.textContent.trim() || b.getAttribute('aria-label')).filter(Boolean).slice(0, 8).join(' | ')

  await say('A German Exchange mailbox, its folders in English', 2200)
  seen.push(`sidebar in English: ${sidebar()}`)

  await say('Settings → General → Language', 1200)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(800)
  await click(radio('Deutsch'))
  await sleep(1200)
  seen.push(`settings: ${$('.settings-body h2')?.textContent}, sections: ${[...document.querySelectorAll('[role=tab]')].map((t) => t.textContent.trim()).join(' | ')}`)
  await say('Settings in German at once', 1600)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)

  await say('The sidebar, Exchange’s folders too', 2000)
  seen.push(`sidebar in German: ${sidebar()}`)
  await click(row(/Q3-Zahlen/))
  await sleep(1500)
  await say('Reading', 1400)
  seen.push(`reader: ${buttons('.reader')}`)
  await say('Writing', 600)
  await press('R', () => keydown(document.body, 'r'))
  await sleep(1500)
  seen.push(`composer: ${[...document.querySelectorAll('.composer input, .composer textarea')].map((f) => f.getAttribute('placeholder') || f.getAttribute('aria-label')).filter(Boolean).join(' | ')}; ${buttons('.composer')}`)
  await sleep(1600)
  await press('Esc', () => keydown(document.activeElement ?? document.body, 'Escape'))
  await sleep(800)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)

  await say('The palette', 600)
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await sleep(1000)
  seen.push(`palette: ${[...document.querySelectorAll('.palette-item')].slice(0, 6).map((o) => o.textContent.trim()).join(' | ')}`)
  await sleep(1800)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)

  await say('And back to English', 1000)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(800)
  await click(radio('English'))
  await sleep(1000)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(1200)
  seen.push(`sidebar back in English: ${sidebar()}`)
  await say('')
  return seen
}

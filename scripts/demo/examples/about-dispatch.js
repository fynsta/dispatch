// The About window, using the existing app icon and theme, without opening a native window.
async ({ sleep, until, $, press, keydown, typeIn, click, say, shot }) => {
  await until('the inbox', () => $('.list-row'), 15000)
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await until('the palette', () => $('.palette-input input'), 15000)
  await typeIn($('.palette-input input'), 'About Dispatch')
  await until('the About command', () => [...document.querySelectorAll('.palette-item')].some((item) => item.innerText.includes('About Dispatch')), 15000)
  await click([...document.querySelectorAll('.palette-item')].find((item) => item.innerText.includes('About Dispatch')))
  await until('the About sheet', () => $('.sheet.about'), 15000)
  const about = $('.sheet.about')
  await until('the icon', () => about.querySelector('img').complete && about.querySelector('img').naturalWidth > 0, 15000)
  await say('Dispatch, its version, and the source — in one compact window', 4200)
  await say('')
  await sleep(900)
  await shot('about-dispatch')
  const result = { text: about.innerText, iconLoaded: about.querySelector('img').naturalWidth > 0,
    source: about.querySelector('a.about-source').getAttribute('href'), license: about.querySelector('footer a').getAttribute('href') }
  await press('Esc', () => keydown(document.activeElement, 'Escape'))
  if ($('.sheet.about')) throw new Error('About did not close')
  return result
}

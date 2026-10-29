// The About window, using the existing app icon and theme, without opening a native window.
async ({ sleep, $, press, keydown, typeIn, click, say, shot }) => {
  const until = async (test) => {
    for (let i = 0; !test() && i < 150; i++) await sleep(100)
    if (!test()) throw new Error('Expected state did not appear')
  }
  await until(() => $('.list-row'))
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await until(() => $('.palette-input input'))
  await typeIn($('.palette-input input'), 'About Dispatch')
  await until(() => [...document.querySelectorAll('.palette-item')].some((item) => item.innerText.includes('About Dispatch')))
  await click([...document.querySelectorAll('.palette-item')].find((item) => item.innerText.includes('About Dispatch')))
  await until(() => $('.sheet.about'))
  const about = $('.sheet.about')
  await until(() => about.querySelector('img').complete && about.querySelector('img').naturalWidth > 0)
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

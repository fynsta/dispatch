// Settings at the foot of the sidebar, where people look for it, and the soft halo that shows focus when moving by keyboard.
async ({ sleep, $, say, press, keydown, click, pointAt, act }) => {
  const seen = []
  const row = () => [...document.querySelectorAll('.sidebar-foot .item')].find((b) => b.textContent.trim() === 'Settings')

  await say('Settings, always at the foot of the sidebar', 1600)
  await pointAt(row(), 1400)
  seen.push(`row: “${row().textContent.trim()}”, titled “${row().title}”`)
  await click(row())
  await sleep(900)
  seen.push(`clicked: Settings window ${$('.sheet.settings') ? 'open' : 'closed'}, row ${row().getAttribute('aria-current') ? 'marked open' : 'not marked'}`)
  await pointAt(null)
  await press('esc', () => keydown(document.activeElement, 'Escape'))
  await sleep(800)
  seen.push(`esc: Settings window ${$('.sheet.settings') ? 'open' : 'closed'}`)

  await say('Moving by keyboard: a soft halo, not a thick line', 1400)
  const stops = [...document.querySelectorAll('.sidebar .item')].slice(0, 4).concat([...document.querySelectorAll('.sidebar .icon')].slice(0, 1), [row()])
  for (const el of stops) {
    await press('⇥', () => {
      keydown(document.body, 'Tab')
      el.focus()
    })
    await sleep(900)
    const style = getComputedStyle(el)
    seen.push(`focus on “${el.getAttribute('aria-label') || el.title || el.textContent.trim()}”: focus-visible ${el.matches(':focus-visible')}, outline ${style.outlineWidth} ${style.outlineColor}, offset ${style.outlineOffset}, background ${style.backgroundColor}`)
  }
  await act(async () => sleep(800))()
  await say('')
  return seen
}

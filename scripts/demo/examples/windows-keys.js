// Dispatch with a PC's keys, as on Windows and Linux: Ctrl for ⌘ in what it does and in what it shows. Run with
// SYSTEM=windows. A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is
// printed, so it returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, keyHere, pointAt }) => {
  const seen = []
  const keys = (selector) => [...document.querySelectorAll(`${selector} kbd`)].map((k) => k.textContent.trim()).filter(Boolean)
  const hover = async (el) => {
    await pointAt(el)
    el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))
    await sleep(1400)
    seen.push(`tooltip: ${$('.tooltip')?.textContent.trim() ?? 'none'}`)
    el.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse' }))
  }

  seen.push(`platform: ${navigator.platform}`)
  await say('Dispatch on Windows and Linux: Ctrl where the Mac has ⌘', 2200)
  await say('Tooltips name the keys as a PC has them')
  await hover($('.pick-all'))

  await say('Ctrl+K opens the command palette, its keys with Ctrl too')
  await press('Ctrl+K', () => keydown(document.body, 'k', { ctrlKey: true, code: 'KeyK' }))
  await sleep(600)
  seen.push(`palette: ${$('.palette') ? 'open' : 'closed'}, keys ${keys('.palette').slice(0, 12).join(' | ')}`)
  await sleep(1600)
  await press('Esc', () => keyHere('Escape'))
  await sleep(400)

  await say('Ctrl+Shift+S hides the sidebar, and shows it again')
  await press('Ctrl+Shift+S', () => keydown(document.body, 'S', { ctrlKey: true, shiftKey: true, code: 'KeyS' }))
  await sleep(700)
  seen.push(`after Ctrl+Shift+S: sidebar ${$('.app.sidebar-hiding') || !$('.sidebar') ? 'hidden' : 'shown'}`)
  await press('Ctrl+Shift+S', () => keydown(document.body, 'S', { ctrlKey: true, shiftKey: true, code: 'KeyS' }))
  await sleep(700)
  seen.push(`again: sidebar ${$('.app.sidebar-hiding') || !$('.sidebar') ? 'hidden' : 'shown'}`)

  await say('? lists every shortcut as Windows and Linux write them')
  await press('?', () => keydown(document.body, '?', { shiftKey: true }))
  await sleep(700)
  seen.push(`sheet: ${keys('.shortcuts').filter((k) => /Ctrl|Shift|Alt/.test(k)).join(' | ')}`)
  await sleep(2600)
  await press('Esc', () => keyHere('Escape'))
  await sleep(400)

  await say('Ctrl+, opens Settings, with the taskbar where the Mac has the Dock')
  await press('Ctrl+,', () => keydown(document.body, ',', { ctrlKey: true, code: 'Comma' }))
  await sleep(900)
  seen.push(`settings: ${[...document.querySelectorAll('.general .stacked > span, .general .choice button')].map((e) => e.textContent.trim()).filter((t) => /Taskbar|Startup|Shift\+U/.test(t)).join(' | ') || 'none'}`)
  await sleep(2400)
  await press('Esc', () => keyHere('Escape'))
  await sleep(500)

  await say('The composer sends with Ctrl+Enter')
  await press('C', () => keydown(document.body, 'c'))
  await sleep(900)
  seen.push(`composer: ${keys('.composer').join(' | ')}`)
  await sleep(1800)
  await press('Esc', () => keyHere('Escape'))
  await sleep(600)
  await say('')
  return seen
}

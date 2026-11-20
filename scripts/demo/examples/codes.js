// Codes: a sign-in or verification code shows above its message, a character to a box, and Copy code copies it; ⌘K has
// Copy code too. Mail with no code, as the offsite's, shows none.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, button, row }) => {
  const seen = []
  const card = () => $('.note.code')
  const shown = () => card()?.getAttribute('aria-label') ?? 'none'

  await say('Codes', 1400)
  await click(row(/Your sign-in code/))
  await until('the code', () => card(), 15000).catch(() => null)
  await sleep(800)
  seen.push(`sign-in mail: ${shown()}`)
  await say('A sign-in code shows above its message', 2400)
  await click(button(/^Copy code$/))
  await sleep(300)
  seen.push(`after the click: ${card()?.querySelector('.note-actions button')?.textContent}`)
  seen.push(`clipboard: ${await navigator.clipboard.readText().catch((e) => `unreadable (${e.message})`)}`)
  await say('Copy code puts it on the clipboard', 2200)

  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)
  await click(row(/Ihr Anmeldecode/))
  await until('the German code', () => card(), 15000).catch(() => null)
  await sleep(800)
  seen.push(`German mail: ${shown()}`)
  await say('German mail too', 1800)
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await until('the palette', () => $('.palette input'), 15000).catch(() => null)
  await typeIn($('.palette input'), 'copy code', 70)
  await sleep(500)
  seen.push(`palette: ${[...document.querySelectorAll('.palette-item')].map((o) => o.textContent).join(' | ')}`)
  await press('↵', () => keyHere('Enter'))
  await sleep(400)
  seen.push(`clipboard after ⌘K: ${await navigator.clipboard.readText().catch((e) => `unreadable (${e.message})`)}`)
  seen.push(`notice: ${$('.toast, .notice, [role=status]')?.textContent?.trim() ?? 'none'}`)
  await say('Or from ⌘K', 2000)

  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)
  await click(row(/Team offsite/))
  await sleep(1200)
  seen.push(`offsite mail: ${shown()}`)
  await say('Mail without a code shows none', 1800)
  await say('')
  return seen
}

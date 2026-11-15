// Clean up mail, an extension: turned on in Settings → Extensions, its command takes a key in Settings → Shortcuts. It
// asks which folders and days to go through and what can go (a usual answer filled in, the last one next time), has AI
// pick those out (the stand-in in ai-stub.mjs answers with the seed's reply), and lists them by reason, each message
// shown beside the list, to look over before they go to Trash.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, setValue, click, palette }) => {
  const seen = []
  const until = async (done, ms = 20000) => {
    for (const end = Date.now() + ms; !done() && Date.now() < end; ) await sleep(100)
  }
  const rows = () => document.querySelectorAll('.list-row').length
  const subjects = () => [...document.querySelectorAll('.list-row')].map((r) => r.querySelector('.subject')?.textContent ?? r.textContent.slice(0, 40)).join(' | ')

  await say('Clean up mail is an extension, off until you turn it on', 2400)
  seen.push(`inbox before: ${rows()}`)
  await palette('Extensions')
  await until(() => $('.extension-settings'))
  await sleep(800)
  await click($('.extension-settings input[role="switch"]'))
  await sleep(1000)
  seen.push(`switch: ${$('.extension-settings input[role="switch"]').checked}`)

  await say('Its command can have a key of its own')
  await click([...document.querySelectorAll('.settings-nav [role="tab"], [role="tab"]')].find((b) => /Shortcuts/.test(b.textContent)))
  await until(() => $('.key-settings'))
  await sleep(500)
  const group = [...document.querySelectorAll('.key-group')].find((b) => /Clean up mail/.test(b.textContent))
  await click(group)
  await sleep(500)
  await click($('[aria-label="Add a key to Clean up mail…"]'))
  await sleep(400)
  await press('⇧⌘L', () => keyHere('L', { code: 'KeyL', metaKey: true, shiftKey: true }))
  await sleep(1200)
  seen.push(`key: ${[...group.closest('section').querySelectorAll('.key-row kbd')].map((k) => k.textContent).join(' ')}`)
  await press('Esc', () => keyHere('Escape'))
  await sleep(800)

  await press('⇧⌘L', () => keydown(document.body, 'L', { code: 'KeyL', metaKey: true, shiftKey: true }))
  await until(() => $('.extension-form'))
  await sleep(600)
  seen.push(`form: ${[...document.querySelectorAll('.extension-form [role="checkbox"]')].map((b) => `${b.textContent.trim()}=${b.getAttribute('aria-checked')}`).join(', ')}`)
  seen.push(`usual: ${$('.extension-form textarea').value}`)
  await say('Folders by account, and a usual answer to change as you like', 2800)
  const area = $('.extension-form textarea')
  area.focus()
  area.setSelectionRange(area.value.length, area.value.length)
  await typeIn(area, ' Keep anything from the bank.', 40)
  await until(() => /message/.test($('.extension-form-note')?.textContent ?? ''))
  seen.push(`note: ${$('.extension-form-note').textContent}`)
  await sleep(1500)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))

  await until(() => $('.extension-review-preview p'))
  await sleep(600)
  seen.push(`review: ${$('.extension-review h2').textContent}: ${[...document.querySelectorAll('.extension-review .extension-group')].map((g) => g.textContent).join(', ')}`)
  await say('Each one picked, by reason, with the message beside it', 2600)
  await press('↓', () => keyHere('ArrowDown'))
  await until(() => /Ten articles/.test($('.extension-review-preview')?.textContent ?? ''))
  seen.push(`preview: ${$('.extension-review-preview').textContent}`)
  await sleep(1200)
  await say('Space keeps one')
  await press('Space', () => keyHere(' '))
  await sleep(1200)
  seen.push(`button: ${$('.extension-review .primary').textContent}`)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await until(() => !$('.extension-review'))
  await sleep(1200)
  seen.push(`toast: ${$('.toast')?.textContent}`)
  await say('In Trash, with Undo')
  await until(() => rows() <= 5, 10000)
  seen.push(`inbox after: ${subjects()}`)
  await sleep(1500)

  await say('Next time, it starts from what you asked last')
  await palette('Clean up mail')
  await until(() => $('.extension-form'))
  await sleep(500)
  seen.push(`remembered: ${$('.extension-form textarea').value}`)
  await sleep(2200)
  await press('Esc', () => keyHere('Escape'))
  await sleep(600)
  return seen
}

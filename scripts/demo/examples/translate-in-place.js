// Translate in place: a German booking mail is translated where its text stands, keeping its table and link, faded until
// the translation arrives, with the subject and the earlier message's row translated too. Pointing at a paragraph shows
// what it said; a selection right-clicked is translated on its own; Always for German translates such mail as it opens.
// Apple's translation is a stand-in (test/fake-translate.ts) answering from the seed.
async ({ sleep, until, $, say, press, keydown, click, pointAt, row }) => {
  const seen = []
  const mail = () => $('iframe.mail')?.contentDocument
  const button = (scope, label) => [...document.querySelectorAll(`${scope} button`)].find((b) => b.textContent === label)
  const need = (el, what) => {
    if (!el) throw new Error(`No ${what}; seen: ${seen.join(' | ')}`)
    return el
  }
  const translated = () => $('.translation-note') && !$('.translation-note[aria-busy]')

  await say('A booking, answered in German', 1800)
  await click(need(row(/Bootsfahrt am/), 'row(/Bootsfahrt am/)'))
  await until('the mail and the offer', () => mail()?.body?.textContent.includes('Steg 3') && $('.translate-offer')).catch(() => null)
  await sleep(1000)
  seen.push(`offer: ${$('.translate-offer')?.textContent}`)
  if (!$('.translate-offer')) return [...seen, `reader: ${$('.reader')?.innerText.slice(0, 400)}`]
  await say('Translate keeps the mail as it is laid out')
  await click(need(button('.translate-offer', 'Translate'), "button('.translate-offer', 'Translate')"))
  await sleep(300)
  seen.push(`while translating: ${mail().querySelectorAll('[data-dispatch-pending]').length} blocks faded, subject “${$('.reader h1')?.textContent}”`)
  await say('Its text stays, faded, until the translation arrives', 1600)
  await until('the translation', translated).catch(() => null)
  await sleep(400)
  seen.push(`table: ${mail().querySelector('table').innerText.replace(/\s+/g, ' ')}`)
  seen.push(`link kept: ${mail().querySelector('a')?.textContent} → ${mail().querySelector('a')?.getAttribute('href')}`)
  seen.push(`subject: ${$('.reader h1')?.textContent}`)
  seen.push(`folded row: ${$('.reader-message.folded')?.textContent}`)
  await say('The subject and the earlier message are translated too', 2600)

  await say('Point at a paragraph to see what it said')
  const rainy = [...mail().querySelectorAll('p')].find((p) => p.textContent.includes('20 minutes'))
  await pointAt(rainy, 2400)
  seen.push(`pointed at: ${$('.footnote-tip')?.textContent}`)
  await pointAt(null)
  await click(need(button('.translation-note', 'Show original'), "button('.translation-note', 'Show original')"))
  await sleep(800)
  seen.push(`original again: ${[...mail().querySelectorAll('p')].at(-2)?.textContent}`)

  await say('Right-click a selection to translate just that')
  const sentence = [...mail().querySelectorAll('p')].find((p) => p.textContent.startsWith('Bitte seien'))
  const words = sentence.firstChild
  const range = mail().createRange()
  range.setStart(words, 0)
  range.setEnd(words, words.data.indexOf('da.') + 3)
  mail().getSelection().removeAllRanges()
  mail().getSelection().addRange(range)
  await pointAt(sentence, 600)
  const box = sentence.getBoundingClientRect()
  sentence.dispatchEvent(new (mail().defaultView.MouseEvent)('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: box.left + 60, clientY: box.top + 10 }))
  await sleep(700)
  seen.push(`menu: ${[...document.querySelectorAll('[role=menuitem]')].map((item) => item.textContent).join(', ')}`)
  await click(need([...document.querySelectorAll('[role=menuitem]')].find((item) => item.textContent.includes('Translate')), 'Translate in the menu'))
  await until('the footnote translated', () => $('.footnote-tip') && !$('.footnote-tip').textContent.includes('Translating')).catch(() => null)
  seen.push(`selection: ${$('.footnote-tip')?.textContent}`)
  await sleep(2400)
  await press('Esc', () => keydown(document.body, 'Escape'))
  mail().getSelection().removeAllRanges()
  await sleep(600)

  seen.push(`after Esc: ${$('.footnote-tip') ? 'note open' : 'note closed'}, ${mail() ? 'conversation still open' : 'conversation closed'}`)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)
  await say('Always for German translates such mail as it opens')
  await click(need(row(/Erinnerung/), 'row(/Erinnerung/)'))
  await until('the offer', () => $('.translate-offer')).catch(() => null)
  await sleep(800)
  await click(need(button('.translate-offer', 'Always for German'), "button('.translate-offer', 'Always for German')"))
  await until('the translation', translated).catch(() => null)
  await sleep(600)
  seen.push(`reminder: ${$('.reader h1')?.textContent} / ${$('.reader-message .plain')?.textContent.slice(0, 60)}`)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)
  await say('Back in the booking, it opens translated', 1200)
  await click(need(row(/Bootsfahrt am/), 'row(/Bootsfahrt am/)'))
  await until('the translated mail', () => translated() && mail()?.body?.textContent.includes('Pier 3')).catch(() => null)
  await sleep(1500)
  seen.push(`reopened: ${$('.reader h1')?.textContent}; ${$('.translation-note')?.textContent}`)
  await say('')
  return seen
}

// Takes the screenshots of the reference on the website (site/reference.html and its pages in site/reference/), into SHOTS:
//
//   THEME=light SHOTS=site/images SCALE=2 scripts/demo/run.sh scripts/demo/examples/site-screens.js
//   THEME=dark SHOTS=site/images/dark SCALE=2 scripts/demo/run.sh scripts/demo/examples/site-screens.js
//
// then turns them into the WebPs the page shows (the dark run keeps only inbox and newsletter):
//
//   for f in site/images/**/*.png; do cwebp -quiet -q 80 -resize 2000 0 $f -o ${f%.png}.webp && rm $f; done
async ({ sleep, $, keydown, keyHere, typeIn, click, pointAt, row, field, top, shot }) => {
  const until = async (done, ms = 20000) => {
    for (const end = Date.now() + ms; !done() && Date.now() < end; ) await sleep(100)
  }
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const open = async (re) => {
    row(re).click()
    await sleep(1500)
  }
  const back = async () => {
    key('Escape')
    await sleep(700)
  }

  seen.push(`rows: ${[...document.querySelectorAll('.list-row')].length}`)
  await shot('inbox')
  key('g')
  key('p')
  await sleep(1500)
  await shot('people')
  key('g')
  key('i')
  await sleep(1500)

  await open(/Team offsite/)
  seen.push(`conversation: ${document.querySelectorAll('.reader-message').length} messages`)
  await shot('conversation')
  await back()

  key('k', { metaKey: true })
  await sleep(500)
  seen.push(`palette: ${$('.palette') ? 'open' : 'closed'}`)
  await shot('palette')
  await back()

  key('j')
  await sleep(300)
  key('h')
  await sleep(500)
  seen.push(`snooze: ${$('.palette') ? 'open' : 'closed'}`)
  await shot('snooze')
  await back()

  key('/')
  await sleep(400)
  await typeIn($('input[aria-label=Search]'), 'with:anna')
  $('input[aria-label=Search]').form.requestSubmit()
  await sleep(1500)
  seen.push(`search rows: ${[...document.querySelectorAll('.list-row')].length}`)
  await shot('search')
  key('Escape')
  await sleep(300)
  $('input[aria-label=Search]') && keydown($('input[aria-label=Search]'), 'Escape')
  await sleep(800)

  await open(/Design review/)
  await shot('invitation')
  await back()

  await open(/account has been limited/)
  await shot('phishing')
  await back()

  await open(/Weekly Build/)
  await shot('newsletter')
  await back()

  key(',', { metaKey: true })
  await sleep(600)
  $('#settings-appearance').click()
  await sleep(500)
  seen.push(`settings: ${$('[role=tab][aria-selected=true]')?.textContent.trim()}`)
  await shot('settings')
  await back()

  key('g')
  key('c')
  await sleep(1500)
  // The week opens at the hour it is filmed, which at night is before the day's events.
  $('.week-grid').scrollTop = 8 * 64 - 16
  await sleep(300)
  seen.push(`calendar: ${document.querySelectorAll('.week .event').length} events`)
  await shot('calendar')
  const planning = [...document.querySelectorAll('.week .event')].find((e) => /Design review/.test(e.textContent))
  await click(planning)
  await pointAt(null)
  await sleep(900)
  seen.push(`event: ${$('.event-detail')?.textContent.slice(0, 40) ?? 'none'}`)
  await shot('calendar-event')
  await back()
  key('g')
  key('k')
  await sleep(1500)
  seen.push(`tasks: ${[...document.querySelectorAll('.tasks-list .task-title')].map((t) => t.textContent).join(' | ')}`)
  await shot('tasks')
  key('g')
  key('i')
  await sleep(800)

  // Several conversations picked at once, and the list of shortcuts.
  for (const k of ['x', 'j', 'x', 'j', 'x']) {
    key(k)
    await sleep(300)
  }
  seen.push(`selected: ${document.querySelector('.toolbar, header')?.textContent.match(/\d+ selected/)?.[0] ?? 'none'}`)
  await shot('selection')
  key('Escape')
  await sleep(500)
  key('?')
  await sleep(700)
  await shot('shortcuts')
  await back()

  // AI in a conversation.
  await open(/Team offsite/)
  keydown(document.body, 'j', { metaKey: true })
  await until(() => $('.ai-exchange') && !$('.ai-exchange[aria-busy]'))
  await shot('ai-summary')
  await typeIn($('.ai-panel input'), 'which week works?', 10)
  keyHere('Enter')
  await until(() => document.querySelectorAll('.ai-exchange').length === 2 && !$('.ai-exchange[aria-busy]'))
  await sleep(500)
  seen.push(`ai: ${[...document.querySelectorAll('.ai-answer')].map((a) => a.textContent.trim().slice(0, 30)).join(' | ')}`)
  await shot('ai-ask')
  keyHere('Escape')
  await back()
  await back()

  // Feeds, a section of their own.
  key('g')
  key('f')
  await sleep(800)
  const feed = [...document.querySelectorAll('nav.sidebar .item')].find((b) => b.querySelector('.name')?.textContent === 'Six Colors')
  await click(feed)
  await sleep(1500)
  seen.push(`feed rows: ${document.querySelectorAll('.list-row').length}`)
  await shot('feeds')
  await open(/iPad/)
  await pointAt(null)
  await shot('feed-item')
  await back()
  key('g')
  key('i')
  await sleep(800)

  // Settings pages.
  for (const id of ['server', 'calendars', 'ai']) {
    key(',', { metaKey: true })
    await sleep(600)
    $(`#settings-${id}`).click()
    await sleep(600)
    seen.push(`settings: ${$('[role=tab][aria-selected=true]')?.textContent.trim()}`)
    await shot(`settings-${id}`)
    await back()
  }

  key('c')
  await sleep(600)
  await typeIn(field('To'), 'jonas', 10)
  await sleep(500)
  keydown(field('To'), 'Enter')
  await typeIn(field('Subject'), 'Re: Q3 numbers', 10)
  // Typed as in the composer, where ↵ in a list starts the next item and twice ends it.
  await typeIn(top(), 'Hi Jonas,\n\nthanks, these look **great**. Two things for the board:\n\n- the *new plans* on their own slide\nchurn next to revenue\n\n\nThe deck is attached.', 5)
  seen.push(`composer: ${JSON.stringify($('.composer .rich-text').value)}`)
  await sleep(400)
  await shot('composer')
  keyHere('Enter', { metaKey: true })
  await sleep(800)
  seen.push(`asked: ${$('.ask')?.getAttribute('aria-label') ?? 'nothing'}`)
  await shot('attachment-check')
  return seen
}

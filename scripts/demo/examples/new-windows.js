// More windows: ⇧⌘O opens the conversation picked in a window of its own, and Calendar, right-clicked in the sidebar,
// opens in another, beside the mail.
async ({ sleep, $, say, press, keydown, click, rightClick, row, nextWindow, showWindow, inWindow }) => {
  const seen = []
  const subject = (doc) => doc.querySelector('.reader h1, .reader .subject')?.textContent?.trim()
  /** Waits for what another window does, by what shows in it. */
  async function until(done, timeout = 15000) {
    for (let waited = 0; !done(); waited += 100) {
      if (waited > timeout) throw new Error(`Waited in vain for ${done}, after ${JSON.stringify(seen)}`)
      await sleep(100)
    }
  }

  await sleep(800)
  await say('A conversation can have a window of its own', 1800)
  await press('J', () => keydown(document.body, 'j'))
  await sleep(400)
  const picked = $('.list-row[data-selected] .subject')?.textContent
  await say('⇧⌘O opens the one selected in a new window')
  await press('⇧⌘O', () => keydown(document.body, 'O', { metaKey: true, shiftKey: true }))
  const first = await nextWindow()
  const one = await showWindow(first, { left: innerWidth * 0.3, top: innerHeight * 0.06, width: innerWidth * 0.45, height: innerHeight * 0.84 })
  await until(() => subject(one.document))
  seen.push(`picked “${picked}”; its window reads “${subject(one.document)}”, sidebar ${one.document.querySelector('.sidebar') ? 'shown' : 'none'}, list ${one.document.querySelector('.list-row') ? 'shown' : 'none'}, title “${one.document.title}”; the main window ${$('.reader') ? 'reads too' : 'still shows the list'}`)
  await say('Just the conversation, while the inbox stays put', 2400)

  await say('Calendar, Tasks, People and folders open in one too')
  // The window of the conversation goes behind, as clicking the main window would put it.
  one.frameElement.parentElement.style.zIndex = -1
  await rightClick([...document.querySelectorAll('.sidebar-foot .item')].find((b) => /Calendar/.test(b.textContent)))
  seen.push(`menu: ${[...document.querySelectorAll('.context-menu [role=menuitem]')].map((i) => i.textContent.trim()).join(' | ')}`)
  await click([...document.querySelectorAll('.context-menu [role=menuitem]')].find((i) => /new window/.test(i.textContent)))
  const second = await nextWindow()
  const two = await showWindow(second, { left: innerWidth * 0.18, top: innerHeight * 0.12, width: innerWidth * 0.66, height: innerHeight * 0.8 })
  await until(() => two.document.querySelector('.calendar'))
  seen.push(`second window: calendar ${two.document.querySelector('.calendar') ? 'shows' : 'missing'}, sidebar ${two.document.querySelector('.sidebar') ? 'shown' : 'none'}; main window ${$('.calendar') ? 'shows the calendar' : 'still shows the mail'}`)
  await say('The calendar alone, beside your mail', 2600)

  await say('⌘N still opens a whole new window; the menu bar has them all', 2200)
  await say('')
  return seen
}

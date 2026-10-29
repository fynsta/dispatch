// A conversation with a reply waiting in Drafts says Draft in the inbox; R carries on with that reply; a draft deleted
// goes for good, not to Trash, and Z brings it back.
async ({ sleep, $, say, press, keydown, keyHere, click, button, row }) => {
  const seen = []
  const marked = () => [...document.querySelectorAll('.list-row')].filter((r) => r.querySelector('.sender .draft-tag')).map((r) => r.querySelector('.subject').textContent)
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const go = async (key, label) => {
    await press(`G ${label}`, () => (keydown(document.body, 'g'), keydown(document.body, key)))
    await sleep(1200)
  }

  await say('A reply waits in Drafts: its conversation says Draft in the inbox', 3000)
  seen.push(`marked in the inbox: ${marked()}`)

  await click(row(/Lunch on Thursday/))
  await sleep(1500)
  await say('R carries on with the reply begun, rather than starting another', 2000)
  await press('R', () => keydown(document.body, 'r'))
  await sleep(1500)
  seen.push(`composer: ${$('.composer') ? 'open' : 'closed'}, text: ${$('.composer .rich-text')?.value.split('\n')[0]}`)
  await sleep(1200)
  await press('Esc', () => keyHere('Escape'))
  await sleep(1500)
  await press('U', () => keydown(document.body, 'u'))
  await sleep(800)

  await go('d', 'D')
  seen.push(`Drafts: ${subjects()}`)
  seen.push(`Done in the toolbar: ${$('header button[aria-label="Done"]')?.disabled ? 'greyed out' : 'enabled'}`)
  await say('# in Drafts deletes the draft for good, not to Trash', 2200)
  await press('#', () => keydown(document.body, '#'))
  await sleep(1500)
  seen.push(`Drafts after #: ${subjects()}, toast: ${$('.toast')?.textContent}`)
  await go('#', '#')
  seen.push(`Trash: ${subjects()}`)
  await say('Trash stays empty', 1800)
  await say('Z puts the draft back in Drafts', 1800)
  await press('Z', () => keydown(document.body, 'z'))
  await sleep(2500)
  await go('d', 'D')
  seen.push(`Drafts after Z: ${subjects()}`)
  await say('E doesn’t mark a draft done', 1600)
  await press('E', () => keydown(document.body, 'e'))
  await sleep(1200)
  seen.push(`after E: ${subjects()}, toast: ${$('.toast')?.textContent}`)

  await go('i', 'I')
  await sleep(1500)
  seen.push(`marked again: ${marked()}`)
  await click(row(/Lunch on Thursday/))
  await sleep(1500)
  await say('In the conversation, Delete draft does the same, apart from Send', 2000)
  seen.push(`Delete draft from Send: ${Math.round(button(/Delete draft/).getBoundingClientRect().left - button(/^\s*Send/).getBoundingClientRect().right)}px`)
  await click(button(/Delete draft/))
  await sleep(1500)
  await press('U', () => keydown(document.body, 'u'))
  await sleep(2500)
  seen.push(`marked after Delete draft: ${marked()}`)
  await say('The mark goes with it', 2000)
  return seen
}

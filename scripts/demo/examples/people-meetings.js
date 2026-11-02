// People's panel for someone: their meetings, coming and past, above their conversations, which leave out the mail
// about a meeting (Anna's invitation); and their groups and where they are saved at the foot, after the files.
async ({ sleep, $, say, press, keydown, shot }) => {
  const seen = []
  const panel = () => $('aside.person')
  const key = (label, k = label.toLowerCase()) => press(label, () => keydown(document.body, k))
  async function until(what, ready, ms = 60000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  const texts = (selector) => [...panel().querySelectorAll(selector)].map((e) => e.textContent.trim())

  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 3)
  await key('G')
  await key('P')
  await until('Anna’s panel', () => panel()?.querySelector('h2')?.textContent === 'Anna Schmidt' && panel().querySelector('.person-meetings') && panel().querySelector('.person-groups'))
  await sleep(1500)
  seen.push(`sections: ${texts(':scope > section > h3').join(' | ')}`)
  seen.push(`meetings: ${texts('.person-event').join(' | ')}`)
  seen.push(`conversations: ${[...panel().querySelectorAll('section')].find((s) => /Conversations/.test(s.querySelector('h3')?.textContent))?.querySelectorAll('.entry .title').length} · ${texts('.entry:not(.person-event):not(.attached) .title').join(' | ')}`)
  seen.push(`groups: ${texts('.person-chip').join(' | ')} · last: ${panel().lastElementChild.textContent.trim()}`)
  await say('Meetings with Anna above the conversations; her invitation isn’t among them', 2400)
  await shot('people-meetings')
  panel().scrollTop = panel().scrollHeight
  await sleep(600)
  await say('Groups and where she is saved at the foot', 1600)
  await shot('people-meetings-foot')
  await say('')
  return seen
}

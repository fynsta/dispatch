// Contact groups: a Google account's labels are suggested in the recipients field, and picking one puts in all its
// members; People's Groups lists them with their members, and ↵ on one writes to all of it. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, field, top }) => {
  const seen = []
  const options = () => [...document.querySelectorAll('.suggestion')].map((o) => o.textContent)
  const rows = () => [...document.querySelectorAll('.list-row.contact strong')].map((s) => s.textContent)
  const key = (label, k = label.toLowerCase()) => press(label, () => keydown(document.body, k))
  // The backend keeps real time while the page runs faster: wait for what it does by what shows.
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 3)
  await sleep(1200)

  await say('Your Google labels are groups to write to', 1800)
  await key('C')
  await until('the composer', () => field('To'))
  await sleep(500)
  await typeIn(field('To'), 'boa')
  await until('the suggestions', () => options().length > 0)
  await sleep(700)
  seen.push(`suggested for "boa": ${options().join(' | ')}`)
  await say('A group shows how many are in it', 1800)
  await press('↵', () => keydown(field('To'), 'Enter'))
  await sleep(600)
  seen.push(`To after ↵: ${field('To').value}`)
  await say('↵ puts in everyone in it, each of them there to take out', 2200)
  await typeIn(field('Subject'), 'Thursday')
  await typeIn(top(), 'Hi all,\n\nsee you on Thursday at six.', 38)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(6500)
  seen.push(`composer after sending: ${$('.composer') ? 'open' : 'closed'}`)

  await say('People lists your groups too', 1600)
  await key('G')
  await key('P')
  await until('People', () => rows().length > 0)
  await sleep(600)
  await click([...document.querySelectorAll('.contacts-head .segmented button')].find((b) => b.textContent === 'Groups'))
  await until('the groups', () => document.querySelector('.group-head'))
  await sleep(900)
  seen.push(`Groups: ${rows().join(' | ')}`)
  seen.push(`head: ${$('.contacts-head h1').textContent}`)
  await say('Each group, then the people in it', 1800)
  await key('J')
  await until('a member in the panel', () => $('aside.person h2'))
  await sleep(1200)
  seen.push(`panel: ${$('aside.person h2').textContent}`)
  await key('K')
  await sleep(600)
  await say('↵ on a group writes to all of it', 1600)
  await key('↵', 'Enter')
  await until('the composer', () => field('To'))
  await sleep(1200)
  seen.push(`To from Groups: ${field('To').value}`)
  return seen
}

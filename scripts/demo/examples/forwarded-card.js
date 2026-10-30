// A forward shows the mail it passes on as a card: who it was from, to whom and when, then the mail as it was; a forward
// in a forward nests. The card's sender opens their panel. A message you forward yourself shows the same way in Sent.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, row, top, field, pointAt }) => {
  const seen = []
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  const frame = () => $('.reader-message iframe.mail')?.contentDocument
  // Each card's head as it reads, in the frame (HTML mail) or the reader (plain text).
  const cardIn = (root) => {
    const heads = [...(root?.querySelectorAll('.dispatch-forwarded-head, .forwarded-card-head') ?? [])]
    return heads.map((h) => h.textContent.replace(/\s+/g, ' ').trim()).join(' › ') || 'no card'
  }
  // Each row as the list shows it: subject, whom the forwarded mail is from, and its line.
  const rows = () => [...document.querySelectorAll('.list-row')].map((r) => [r.querySelector('.subject'), r.querySelector('.list-origin'), r.querySelector('.snippet')].map((e) => e?.textContent ?? '–').join(' | '))
  try {
    await until(() => row(/Room booking/))
    await say('The list says whose mail a forward passes on, and shows the note, not the header', 3400)
    seen.push(`list: ${rows().join(' / ')}`)
    await say('Opened, the mail it passes on is a card', 2200)
    await click(row(/Room booking/))
    await until(() => frame()?.querySelector('.dispatch-forwarded'))
    seen.push(`Lea's forward: ${cardIn(frame())}; header text left: ${/Forwarded message/.test(frame()?.body.textContent ?? '') ? 'yes' : 'no'}`)
    await say('Lea’s note, then Anna’s mail: never folded away like a quote', 3200)
    await say('Anna’s name opens her panel', 1400)
    // The helpers' pointer can't reach into the mail's frame, so the click goes to the link itself.
    frame().querySelector('a.dispatch-forwarded-from').click()
    await sleep(1400)
    seen.push(`panel: ${$('aside.person h2')?.textContent ?? 'none'}`)
    await sleep(1600)
    keydown(document.body, 'Escape')
    await sleep(500)

    await say('Forwarded on and on: the cards nest', 1800)
    await click(row(/Invoice 2026-118/))
    await until(() => $('.reader-message .forwarded-card'))
    seen.push(`Jonas's forward: ${cardIn($('.reader-message .plain'))}`)
    await sleep(2600)
    keydown(document.body, 'Escape')
    await sleep(500)

    await say('Forwarding Anna’s mail yourself', 1800)
    await click(row(/Budget for the offsite/))
    await sleep(1000)
    await press('F', () => keydown(document.body, 'f'))
    await sleep(700)
    await until(() => $('.composer-forwarded iframe')?.contentDocument?.querySelector('.dispatch-forwarded'))
    seen.push(`composer: text "${top().value.trim()}"; card: ${cardIn($('.composer-forwarded iframe').contentDocument)}`)
    await say('The composer shows Anna’s mail as the same card, below what you write', 3000)
    await typeIn(field('To'), 'ben@test.local')
    await typeIn(top(), 'Ben, can you approve this?', 40)
    await sleep(1200)
    await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
    await sleep(6500)
    await say('In Sent, it shows the same way', 1600)
    await press('G T', () => (keydown(document.body, 'g'), keydown(document.body, 't')))
    await until(() => row(/Budget for the offsite/))
    seen.push(`Sent: ${rows().join(' / ')}`)
    await sleep(1800)
    await click(row(/Budget for the offsite/))
    await until(() => frame()?.querySelector('.dispatch-forwarded') ?? $('.reader-message .forwarded-card'))
    seen.push(`your forward: ${cardIn(frame() ?? $('.reader-message .plain'))}`)
    await pointAt(null)
    await sleep(3000)
    await say('')
  } catch (e) {
    seen.push(`failed: ${e.message}`)
  }
  return seen
}

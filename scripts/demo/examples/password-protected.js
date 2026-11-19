// Password-protected files: an invoice from a stranger, in a ZIP with its password in the mail, which the reader warns of;
// then an answer to Mira, who has no certificate or key, sent password-protected with its budget attached.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, button, row, top, pickFiles }) => {
  const seen = []
  const until = async (test, tries = 40) => {
    for (let i = 0; i < tries && !test(); i++) await sleep(250)
  }
  const open = async (re) => {
    if (!row(re)) await press('Esc', () => keydown(document.body, 'Escape'))
    await until(() => row(re), 20)
    await click(row(re))
    await until(() => $('.reader .files, .reader .plain, .reader iframe'))
    await sleep(700)
  }
  await until(() => $('.list-row'))
  await sleep(1200)
  seen.push(`inbox: ${[...document.querySelectorAll('.list-row .subject')].map((r) => r.textContent).join(', ')}`)

  await say('An invoice from someone Mila has never written to', 2000)
  await open(/Your invoice for October/)
  seen.push(`hint: ${$('.reader .caution')?.textContent.trim() ?? 'none'}`)
  seen.push(`file: ${$('.reader .files .file')?.getAttribute('title') ?? 'no title'}`)
  await say('Its ZIP has a password, so nothing could check it for viruses', 3200)

  await say('Mira has no certificate or key: her answer goes password-protected')
  await open(/Budget for the offsite/)
  await press('R', () => keydown(document.body, 'r'))
  await sleep(900)
  await typeIn(top(), 'Hi Mira, the budget is attached, and the room code is 4711.', 36)
  pickFiles('Offsite budget.xlsx')
  await click($('.composer button[aria-label="Attach"]'))
  await sleep(700)
  await press('⌘⇧L', () => keyHere('L', { metaKey: true, shiftKey: true }))
  await until(() => $('.composer .protected'), 20)
  await sleep(500)
  const password = $('.composer .protected .password')?.textContent
  seen.push(`password: ${password}; note: ${$('.composer .protected')?.textContent.trim()}`)
  await say('A password made for it, to give her by phone or text', 2800)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  // Sending waits five seconds, in which Z takes it back.
  await sleep(6500)

  await say('What goes says where the message is; the rest opens with the password')
  await press('G T', async () => (keydown(document.body, 'g'), await sleep(80), keydown(document.body, 't')))
  await until(() => row(/Budget for the offsite/))
  await open(/Budget for the offsite/)
  seen.push(`sent: ${$('.reader .plain, .reader')?.textContent.match(/The message is in[^.]*\.[^.]*\./)?.[0] ?? 'missing'}`)
  seen.push(`sent files: ${[...document.querySelectorAll('.reader .files .file')].map((f) => f.textContent.trim()).join(', ')}`)
  seen.push(`4711 in the clear: ${$('.reader')?.textContent.includes('4711')}`)
  seen.push(`warning on Mila's own: ${$('.reader .caution')?.textContent.trim() ?? 'none'}`)
  await sleep(2800)
  await say('')
  return seen
}

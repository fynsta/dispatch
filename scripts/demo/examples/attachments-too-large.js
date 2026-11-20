// The composer shows what the attached files come to, says so once that is more than the account can send, and asks
// before sending them. What it returns is printed, to check the video showed what it says.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, button, field, top }) => {
  const seen = []
  const asked = () => $('.ask')?.getAttribute('aria-label') ?? 'nothing'
  const files = () => [...document.querySelectorAll('.composer .file-card-name')].map((f) => f.textContent.trim()).join(', ')
  const total = () => `${$('.files-total')?.textContent ?? 'none'}${$('.files-total.over') ? ' (red)' : ''}`
  const send = () => keyHere('Enter', { metaKey: true })
  // Files of a size, as the file picker would give them; pickFiles' are a line long.
  const attach = (...made) => {
    const input = $('.composer input[type=file]')
    const list = new DataTransfer()
    for (const [name, bytes, type] of made) list.items.add(new File([new Uint8Array(bytes)], name, { type }))
    input.files = list.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }

  await say('Attachments too large', 1800)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'anna@test.local')
  await typeIn(field('Subject'), 'Workshop recording')
  await typeIn(top(), 'Hi Anna,\n\nhere are the agenda and the recording of Thursday’s workshop.', 32)
  await say('Attaching the agenda and the recording')
  attach(['agenda.pdf', 1_200_000, 'application/pdf'])
  await sleep(1200)
  seen.push(`with the agenda: ${files()}, total ${total()}`)
  attach(['workshop.mov', 45_000_000, 'video/quicktime'])
  // Reading 45 MB takes the page a moment.
  await until('the warning', () => $('.too-large'), 10000).catch(() => null)
  seen.push(`with the recording: ${files()}, total ${total()}`)
  seen.push(`says: ${$('.too-large')?.textContent ?? 'nothing'}`)
  const accounts = await (await fetch('/api/accounts', { headers: { 'x-dispatch-token': sessionStorage.getItem('token') ?? '' } })).json()
  const id = (accounts.accounts ?? accounts)[0]?.id
  seen.push(`the server takes: ${JSON.stringify(await (await fetch(`/api/accounts/${id}/largest`, { headers: { 'x-dispatch-token': sessionStorage.getItem('token') ?? '' } })).json())}`)
  // Drafts takes it two seconds after the change, files and all.
  await until('the draft saved', () => /Saved/.test($('.composer-foot .muted')?.textContent ?? ''), 10000).catch(() => null)
  seen.push(`saving: ${$('.composer-foot .muted')?.textContent ?? 'nothing'}`)
  await say('What they come to shows after them, in red once it’s more than the server takes', 3200)
  await press('⌘↵', send)
  seen.push(`asked about: ${asked()}: ${$('.ask span')?.textContent}`)
  if (!$('.ask')) return seen
  await say('Sending asks first', 2400)
  await say('Remove the largest takes off the recording')
  await click(button(/Remove the largest/))
  await sleep(800)
  seen.push(`after removing: ${files()}, total ${total()}, note ${$('.too-large') ? 'shown' : 'gone'}`)
  await say('The rest fits, so it sends straight away', 2000)
  await press('⌘↵', send)
  seen.push(`after ⌘↵: asked about ${asked()}, composer ${$('.composer') ? 'open' : 'closed'}`)
  // Sending waits five seconds, in which Z takes it back.
  await sleep(6500)
  await say('')
  return seen
}

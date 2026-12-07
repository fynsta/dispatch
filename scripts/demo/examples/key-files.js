async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, button, row, field, top, fileOf, compose, sent }) => {
  const seen = []
  const note = () =>
    [...[...document.querySelectorAll('.reader [aria-label="Signature and encryption"]')].map((n) => n.textContent.trim()), ...[...document.querySelectorAll('.reader .signed-mark')].map((m) => m.getAttribute('aria-label'))].join(' / ') || 'nothing'
  const lock = () => $('.composer button[aria-label=Encrypted], .composer button[aria-label="Not encrypted"]')?.getAttribute('aria-label')
  const unencryptable = () => $('.composer .unencryptable')?.textContent.trim() ?? 'nothing'
  const files = () => [...document.querySelectorAll('.composer .file-card-name')].map((f) => f.textContent.trim())
  const open = async (re) => {
    if (!row(re)) await press('Esc', () => keydown(document.body, 'Escape'))
    await until('the mail', () => row(re), 5000).catch(() => null)
    await click(row(re))
    await until('the reader', () => $('.reader .body, .reader .secured, .reader .caution'), 10000).catch(() => null)
    await sleep(900)
  }
  await until('the inbox', () => $('.list-row'), 10000).catch(() => null)
  await sleep(1200)
  seen.push(`inbox: ${[...document.querySelectorAll('.list-row .subject')].map((r) => r.textContent).join(', ')}`)

  await say('Mila adds her PGP key, to open mail encrypted to her')
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await click(await until('Accounts', () => $('#settings-accounts'), 5000))
  await click(await until('her account', () => $('.account-row'), 5000))
  await until('the PGP key', () => $('input[aria-label="Key file"]'), 10000)
  await sleep(600)
  const pgpKey = $('input[aria-label="Key file"]').closest('.certificate')
  pgpKey.scrollIntoView({ block: 'center', behavior: 'smooth' })
  await sleep(700)
  const input = $('input[aria-label="Key file"]')
  const file = await fileOf('scripts/demo/examples/mila-pgp.asc', 'mila.asc')
  input.click = () => {
    const files = new DataTransfer()
    files.items.add(file)
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  await click(button(/^Add key…/))
  await sleep(500)
  await click(button(/^Add key$/))
  await until('the key', () => pgpKey.querySelector('.fingerprint'), 10000).catch(() => null)
  seen.push(`PGP key: ${pgpKey.querySelector('.certificate-what')?.textContent.trim().slice(0, 60)}`)
  await sleep(1200)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(900)

  await say('Ben’s mail has his public key attached, as a file')
  await open(/My PGP key/)
  seen.push(`Ben's mail: ${[...document.querySelectorAll('.reader .file-card-name')].map((a) => a.textContent.trim()).join(', ') || 'no files shown'}`)
  await say('Dispatch keeps it as his', 2400)

  await say('Lena’s mail was encrypted to three people')
  await open(/Offsite: the house/)
  seen.push(`Lena's mail: ${note()}; text: ${$('.reader')?.textContent.includes('4711') ? 'shown' : 'missing'}`)
  await say('It tells Mila which keys Max and Carla have, inside the encryption', 3000)

  await say('A message to Ben, Max and Carla')
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(500)
  await compose()
  await typeIn(field('To'), 'ben@test.local, max@test.local, carla@test.local')
  await typeIn(field('Subject'), 'The house')
  await typeIn(top(), 'Hi all, I will bring the key for the house. Please write back encrypted.', 36)
  await press('⌘⇧E', () => keyHere('E', { metaKey: true, shiftKey: true }))
  await until('the lock', () => lock() === 'Encrypted', 2500).catch(() => null)
  await sleep(1400)
  seen.push(`to all three: ${lock()}; can't: ${unencryptable()}`)
  await say('Encrypted to all three: Ben’s key came as a file, Max’s and Carla’s as gossip', 3200)

  await say('The Key button attaches Mila’s own public key')
  await click($('.composer button[aria-label=Key]'))
  await until('the key file', () => files().length, 5000).catch(() => null)
  await sleep(900)
  seen.push(`attached: ${files().join(', ')}`)
  await say('So their apps can encrypt their answers, too', 2400)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sent()

  await say('In Sent, it is encrypted, with the key attached')
  await press('G T', async () => (keydown(document.body, 'g'), await sleep(80), keydown(document.body, 't')))
  await until('the sent mail', () => row(/The house/), 10000).catch(() => null)
  await open(/The house/)
  seen.push(`sent: ${note()}; files: ${[...document.querySelectorAll('.reader .file-card-name')].map((a) => a.textContent.trim()).join(', ')}`)
  await sleep(2400)
  await say('')
  return seen
}

// PGP keys that travel with mail: Mila adds his PGP key (a test one, mila-pgp.asc), opens Ben's mail, which has his public key
// attached as a .asc file, and Lena's, encrypted to Mila, Max and Carla, which says in Autocrypt-Gossip headers inside
// what keys Max and Carla have; then a message to Ben, Max and Carla can be encrypted, though none of them ever wrote to
// Mila, and carries Mila's own public key as a file, which the composer's Key button attaches.
// The keys in key-files.seed.json are test ones.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, button, row, field, top, fileOf }) => {
  const seen = []
  const note = () => [...document.querySelectorAll('.reader [aria-label="Signature and encryption"]')].map((n) => n.textContent.trim()).join(' / ') || 'nothing'
  // The composer's buttons are icons, named by their labels.
  const lock = () => $('.composer button[aria-label=Encrypted], .composer button[aria-label="Not encrypted"]')?.getAttribute('aria-label')
  const unencryptable = () => $('.composer .unencryptable')?.textContent.trim() ?? 'nothing'
  const files = () => [...document.querySelectorAll('.composer .file')].map((f) => f.textContent.trim())
  const until = async (test, tries = 40) => {
    for (let i = 0; i < tries && !test(); i++) await sleep(250)
  }
  // The reader shows in place of the list; Esc goes back to it.
  const open = async (re) => {
    if (!row(re)) await press('Esc', () => keydown(document.body, 'Escape'))
    await until(() => row(re), 20)
    await click(row(re))
    await until(() => $('.reader .body, .reader .secured, .reader .caution'))
    await sleep(900)
  }
  await until(() => $('.row'))
  await sleep(1200)
  seen.push(`inbox: ${[...document.querySelectorAll('.row .subject')].map((r) => r.textContent).join(', ')}`)

  await say('Mila adds his PGP key, to open mail encrypted to him')
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await click($('#settings-accounts'))
  await sleep(700)
  await click($('.account-row'))
  await sleep(900)
  const advanced = $('.account-settings .advanced')
  advanced.querySelector('summary').scrollIntoView({ block: 'center', behavior: 'smooth' })
  await sleep(500)
  await click(advanced.querySelector('summary'))
  await sleep(500)
  const pgpKey = $('input[aria-label="Key file"]').closest('.certificate')
  pgpKey.scrollIntoView({ block: 'center', behavior: 'smooth' })
  await sleep(700)
  // In place of the file picker: the secret key, as another app exports it.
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
  await until(() => pgpKey.querySelector('.fingerprint'))
  seen.push(`PGP key: ${pgpKey.querySelector('.certificate-what')?.textContent.trim().slice(0, 60)}`)
  await sleep(1200)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(900)

  await say('Ben’s mail has his public key attached, as a file')
  await open(/My PGP key/)
  seen.push(`Ben's mail: ${[...document.querySelectorAll('.reader .attachment, .reader .file')].map((a) => a.textContent.trim()).join(', ') || 'no files shown'}`)
  await say('Dispatch keeps it as his', 2400)

  await say('Lena’s mail was encrypted to three people')
  await open(/Offsite: the house/)
  seen.push(`Lena's mail: ${note()}; text: ${$('.reader')?.textContent.includes('4711') ? 'shown' : 'missing'}`)
  await say('It tells Mila which keys Max and Carla have, inside the encryption', 3000)

  await say('A message to Ben, Max and Carla')
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(500)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(600)
  await typeIn(field('To'), 'ben@test.local, max@test.local, carla@test.local')
  await typeIn(field('Subject'), 'The house')
  await typeIn(top(), 'Hi all, I will bring the key for the house. Please write back encrypted.', 36)
  await press('⌘⇧E', () => keyHere('E', { metaKey: true, shiftKey: true }))
  await until(() => lock() === 'Encrypted', 10)
  await sleep(1400)
  seen.push(`to all three: ${lock()}; can't: ${unencryptable()}`)
  await say('Encrypted to all three: Ben’s key came as a file, Max’s and Carla’s as gossip', 3200)

  await say('The Key button attaches Mila’s own public key')
  await click($('.composer button[aria-label=Key]'))
  await until(() => files().length, 20)
  await sleep(900)
  seen.push(`attached: ${files().join(', ')}`)
  await say('So their apps can encrypt their answers, too', 2400)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(6500)

  await say('In Sent, it is encrypted, with the key attached')
  await press('G T', async () => (keydown(document.body, 'g'), await sleep(80), keydown(document.body, 't')))
  await until(() => row(/The house/))
  await open(/The house/)
  seen.push(`sent: ${note()}; files: ${[...document.querySelectorAll('.reader .attachment, .reader .file')].map((a) => a.textContent.trim()).join(', ')}`)
  await sleep(2400)
  await say('')
  return seen
}

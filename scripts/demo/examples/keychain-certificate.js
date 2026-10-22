// S/MIME with the key left in the Keychain: Lena's signed mail can't be vouched for, and mail encrypted to Mila can't be
// opened, until Mila picks his certificate from his Keychain in the account's settings in place of a .p12 file. The
// key stays in the Keychain (a stand-in for it here, as the demo never opens the user's own), Dispatch asks it to sign
// and to open each message, and the reply goes signed, which Sent shows. Mila's certificate in keychain-certificate.seed.json's
// `keychain` is smime.js's, a test one made by an authority of its own, valid until 2036.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, button, row, top }) => {
  const seen = []
  const note = () => [...document.querySelectorAll('.reader [aria-label="Signature and encryption"]')].map((n) => n.textContent.trim()).join(' / ') || 'nothing'
  // The reader shows in place of the list; Esc goes back to it.
  const open = async (re) => {
    if (!row(re)) await press('Esc', () => keydown(document.body, 'Escape'))
    for (let i = 0; i < 60 && !row(re); i++) await sleep(250)
    await click(row(re))
    for (let i = 0; i < 40 && !$('.reader .secured, .reader .caution'); i++) await sleep(250)
    await sleep(600)
  }
  for (let i = 0; i < 40 && !$('.row'); i++) await sleep(250)
  await sleep(1200)
  seen.push(`inbox: ${[...document.querySelectorAll('.row .subject')].map((r) => r.textContent).join(', ')}`)

  await say('Lena signs her mail with S/MIME', 1800)
  await open(/Offsite agenda/)
  seen.push(`agenda, before: ${note()}`)
  await say('Dispatch checks the signature, and can’t vouch for her certificate yet', 2600)
  await open(/Your new role/)
  seen.push(`new role, before: ${note()}`)
  await say('This one is encrypted to Mila’s certificate, which Dispatch doesn’t have yet', 2600)

  await say('Add the certificate in the account’s settings')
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
  $('.certificate')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  await sleep(700)
  for (let i = 0; i < 40 && !$('.keychain-identities'); i++) await sleep(250)
  const listed = $('.keychain-identities')
  seen.push(`in the Keychain: ${listed?.textContent.replace(/\s+/g, ' ').trim()}`)
  listed?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  await say('Mila’s certificate is in his Keychain, where Mail finds it too', 2600)
  await click(button(/^Use$/))
  for (let i = 0; i < 40 && !$('.certificate-what'); i++) await sleep(250)
  seen.push(`certificate: ${$('.certificate-what')?.textContent.trim()}; signs new mail: ${$('.certificate input[type=checkbox]')?.checked}; ${[...document.querySelectorAll('.certificate .hint')].map((h) => h.textContent).find((t) => /Keychain/.test(t))}`)
  await say('The key stays in the Keychain, where macOS decides who may use it', 3000)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(900)

  await open(/Your new role/)
  seen.push(`new role, after: ${note()}; text: ${$('.reader')?.textContent.includes('72,000') ? 'shown' : 'missing'}`)
  await say('Decrypted, and signed by Lena', 2600)
  await open(/Offsite agenda/)
  seen.push(`agenda, after: ${note()}`)
  await say('Her certificate is from the same authority as Mila’s, so it is trusted', 2600)

  await open(/New bank details/)
  seen.push(`bank details: ${note()}`)
  await say('Someone changed the account number on its way', 2800)

  await say('A reply goes signed')
  await open(/Offsite agenda/)
  await press('R', () => keydown(document.body, 'r'))
  await sleep(900)
  await typeIn(top(), 'Thanks Lena, see you there!', 40)
  // The composer's buttons are icons, named by their labels.
  const signButton = () => $('.composer button[aria-label=Signed], .composer button[aria-label=Unsigned]')?.getAttribute('aria-label')
  seen.push(`composer: ${signButton()}`)
  await say('⌘⇧S would send it unsigned…', 1400)
  await press('⌘⇧S', () => keyHere('S', { metaKey: true, shiftKey: true }))
  seen.push(`after ⌘⇧S: ${signButton()}`)
  await sleep(900)
  await say('…and again signed', 1200)
  await press('⌘⇧S', () => keyHere('S', { metaKey: true, shiftKey: true }))
  seen.push(`after ⌘⇧S again: ${signButton()}`)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  // Sending waits five seconds, in which Z takes it back.
  await sleep(6500)

  await say('In Sent, it shows as signed by Mila')
  await press('G T', async () => (keydown(document.body, 'g'), await sleep(80), keydown(document.body, 't')))
  for (let i = 0; i < 40 && !row(/Offsite agenda/); i++) await sleep(250)
  await open(/Offsite agenda/)
  seen.push(`sent: ${note()}`)
  await sleep(2400)
  await say('')
  return seen
}

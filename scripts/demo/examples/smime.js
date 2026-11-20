// S/MIME: a signature checked as a message opens, one that doesn't hold, and mail encrypted to you, which opens once
// your certificate is added to the account; then a reply that goes signed, which Sent shows as signed.
// The certificates in smime.seed.json and below, Mila's as a .p12 file with the password "dispatch", are test ones,
// made with test/smime.js by an authority of their own, valid until 2036.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, button, row, top }) => {
  const P12 = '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'
  const seen = []
  const note = () => [...document.querySelectorAll('.reader [aria-label="Signature and encryption"]')].map((n) => n.textContent.trim()).join(' / ') || 'nothing'
  // The reader shows in place of the list; Esc goes back to it.
  const open = async (re) => {
    if (!row(re)) await press('Esc', () => keydown(document.body, 'Escape'))
    await until('the row', () => row(re), 3000).catch(() => null)
    await click(row(re))
    await until('the signature note', () => $('.reader .secured, .reader .caution'), 10000).catch(() => null)
    await sleep(600)
  }
  await until('the inbox', () => $('.list-row'), 10000).catch(() => null)
  await sleep(1200)
  seen.push(`inbox: ${[...document.querySelectorAll('.list-row .subject')].map((r) => r.textContent).join(', ')}`)

  await say('Lena signs her mail with S/MIME', 1800)
  await open(/Offsite agenda/)
  seen.push(`agenda, before: ${note()}`)
  await say('Dispatch checks the signature, and can’t vouch for her certificate yet', 2600)
  await open(/Your new role/)
  seen.push(`new role, before: ${note()}`)
  await say('This one is encrypted to Mila’s certificate, which Dispatch doesn’t have yet', 2600)

  await say('Add the certificate in Settings → Advanced')
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await click($('#settings-advanced'))
  await sleep(900)
  $('.certificate')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  await sleep(700)
  // In place of the file picker: Mila's .p12 file, as Keychain Access exports it.
  const input = $('input[aria-label="Certificate file"]')
  input.click = () => {
    const files = new DataTransfer()
    files.items.add(new File([Uint8Array.from(atob(P12), (c) => c.charCodeAt(0))], 'Mila Krause.p12', { type: 'application/x-pkcs12' }))
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  await click(button(/^Add certificate…/))
  await sleep(500)
  await typeIn($('.certificate input[type=password]'), 'dispatch', 60)
  await click(button(/^Add certificate$/))
  await until('the certificate', () => $('.certificate-what'), 10000).catch(() => null)
  seen.push(`certificate: ${$('.certificate-what')?.textContent.trim()}; signs new mail: ${$('.certificate input[type=checkbox]')?.checked}`)
  await say('It signs new mail, and opens mail encrypted to it', 2600)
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
  await until('the Offsite agenda row', () => row(/Offsite agenda/), 10000).catch(() => null)
  await open(/Offsite agenda/)
  seen.push(`sent: ${note()}`)
  await sleep(2400)
  await say('')
  return seen
}

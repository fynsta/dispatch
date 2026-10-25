// Run with PROVIDERS=1: source assertions, Unicode, local reputation and receiver-validated BIMI.
async ({ sleep, $, say, press, keydown, click, row, typeIn }) => {
  const seen = []
  const until = async (test) => {
    for (let i = 0; !test() && i < 150; i++) await sleep(100)
    if (!test()) throw new Error('Expected state did not appear')
  }
  const note = () => $('.caution')?.innerText.replace(/\s+/g, ' ').trim() ?? 'no warning'
  const show = async (subject, expected) => {
    await until(() => row(subject))
    await click(row(subject))
    await until(() => $('.message'))
    await sleep(500)
    const warning = note()
    if (expected ? !warning.includes(expected) : warning !== 'no warning') throw new Error(`Unexpected warning: ${warning}`)
    seen.push({ subject: subject.source, warning })
  }
  const back = async () => {
    await say('')
    await press('Esc', () => keydown(document.body, 'Escape'))
    await until(() => row(/Your Microsoft account/))
  }
  await show(/Your Microsoft account/, 'Microsoft, but it was sent from office.co.uk')
  await say('The same domain label no longer proves a company identity', 3200)
  await back()
  await show(/Your bank account/, 'Sparkasse, but it was sent from sparkasse-banana.de')
  await say('A bank-like prefix alone no longer exempts a sender', 3000)
  await back()
  await show(/A familiar-looking name/, 'made to look like PayPal')
  await say('Published Unicode mappings detect the borrowed letters', 3000)
  await back()
  await show(/A trusted sender with a listed link/, 'PhishTank lists https://phishing-example.test/account')
  await until(() => [...document.querySelectorAll('.message p')].some((p) => p.innerText.includes('validated a brand mark')))
  seen.push({ mark: [...document.querySelectorAll('.message p')].find((p) => p.innerText.includes('validated a brand mark')).innerText })
  await say('A validated brand mark and sender trust do not hide a listed link', 3800)
  const link = $('.message iframe')?.contentDocument?.querySelector('a')
  if (!link) throw new Error('Expected account link')
  await click(link)
  await until(() => $('.link-ask'))
  seen.push({ prompt: $('.link-ask').innerText.replace(/\s+/g, ' ').trim() })
  await say('The listed URL still asks before opening', 2600)
  await press('Esc', () => keydown($('.link-ask'), 'Escape'))
  await back()
  await show(/A sourced official domain/, null)
  await say('An exact sourced official domain resolves the identity claim', 2800)
  await back()
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await until(() => $('#settings-advanced'))
  await click($('#settings-advanced'))
  await until(() => $('.settings-body [role=status]')?.innerText.includes('Phishing list updated'))
  const privacy = $('.settings-body').innerText
  if (privacy.includes('AGPL-3.0-or-later') || !privacy.includes('not sent to PhishTank')) throw new Error('The license is still in settings, or the privacy explanation is missing')
  seen.push({ settings: privacy.replace(/\s+/g, ' ').trim() })
  await say('Local URL checks stay in mail settings', 2800)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await until(() => $('.palette-input input'))
  await typeIn($('.palette-input input'), 'About Dispatch')
  await until(() => [...document.querySelectorAll('.palette-item')].some((item) => item.innerText.includes('About Dispatch')))
  await click([...document.querySelectorAll('.palette-item')].find((item) => item.innerText.includes('About Dispatch')))
  await until(() => $('[role=dialog][aria-label="About Dispatch"]'))
  const about = $('[role=dialog][aria-label="About Dispatch"]')
  if (!about.innerText.includes('AGPL-3.0-or-later') || !about.querySelector('a[href="/source"]')) throw new Error('Missing license or source link in About')
  seen.push({ about: about.innerText.replace(/\s+/g, ' ').trim() })
  await say('The license, version and source belong in About Dispatch', 3400)
  await say('')
  return seen
}

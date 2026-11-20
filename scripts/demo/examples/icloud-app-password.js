// Adding an iCloud address: before the password, why iCloud takes an app-specific one and not the Apple Account's (as
// Outlook and every other mail app does), the steps to make one and the link; the field named for it, and a password that
// isn't one pointed out before iCloud refuses it. The seed leaves Dispatch without an account (`welcome`).
async ({ sleep, until, $, say, typeIn, click, setValue, pointAt }) => {
  const seen = []
  const field = () => $('.accounts input[type=password]') ?? $('input[type=password]')
  // Leaves the field, as Tab would.
  const leave = () => (field().focus(), field().blur())
  const label = () => field()?.closest('label')?.querySelector('span')?.textContent

  await sleep(1200)
  await typeIn($('.welcome-field input'), 'nora@icloud.com')
  await click($('.welcome-field .go'))
  await until('the app password guide', () => $('.app-password'))
  seen.push(`guide: ${$('.app-password h3').textContent}`)
  seen.push(`why: ${$('.app-password p').textContent}`)
  seen.push(`steps: ${[...document.querySelectorAll('.app-password li')].map((li) => li.textContent).join(' | ')}`)
  seen.push(`link: ${$('.app-password a').textContent} → ${$('.app-password a').href}`)
  seen.push(`field: ${label()}, placeholder ${field().placeholder}`)
  await say('iCloud says before the password which one it takes, and why', 3000)
  await pointAt($('.app-password ol'))
  await say('…with the steps to make one in your Apple Account', 3000)
  await pointAt($('.app-password a'))
  await say('…and a link straight there', 2200)
  await pointAt(null)

  await typeIn(field(), 'MyApplePassword1!')
  leave()
  await until('the warning', () => $('.password-warning'))
  seen.push(`warned: ${$('.password-warning').textContent}`)
  await say('An Apple Account password is pointed out before iCloud refuses it', 3200)

  setValue(field(), '')
  await typeIn(field(), 'abcd-efgh-ijkl-mnop')
  leave()
  await sleep(600)
  seen.push(`app password warned: ${Boolean($('.password-warning'))}`)
  await say('An app-specific password is taken as it is', 2600)
  return seen
}

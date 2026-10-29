// Settings, redesigned: its sections in groups, the accounts with what each is used for, a Google account's permissions
// as one card, Calendars and Tasks as sections of their own; and adding a Google account asks for everything at once, on
// one consent screen. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, setValue, click, consent }) => {
  const seen = []
  const inSheet = (re) => [...document.querySelectorAll('.sheet button')].find((b) => re.test(b.textContent))
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 2)
  await sleep(800)

  await say('Settings, its sections in groups')
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await until('settings', () => $('.settings-nav'))
  await sleep(1400)
  seen.push(`nav: ${[...document.querySelectorAll('.settings-nav .settings-heading, .settings-nav [role=tab]')].map((e) => e.textContent.trim()).join(' | ')}`)

  await say('Accounts say what each is used for', 1200)
  await click(inSheet(/^\s*Accounts$/))
  await sleep(1400)
  seen.push(`accounts: ${[...document.querySelectorAll('.account-row')].map((r) => r.textContent).join(' | ')}`)

  await say('A Google account’s permissions, as one card')
  await click([...document.querySelectorAll('.account-row')].find((r) => r.textContent.includes('mila@gmail.com')))
  await until('permissions', () => document.querySelectorAll('.permissions li').length)
  $('.permissions')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  await sleep(2400)
  seen.push(`permissions: ${$('.permissions-head')?.textContent} / ${[...document.querySelectorAll('.permissions li')].map((li) => `${li.className} ${li.textContent.trim()}`).join(' | ')}`)

  await say('Calendars, in Settings now')
  await click(inSheet(/^\s*Calendars$/))
  await sleep(2200)
  seen.push(`calendars: ${[...document.querySelectorAll('.calendar-group h3')].map((h) => h.textContent.trim()).join(' | ')}`)
  await say('Tasks too')
  await click(inSheet(/^\s*Tasks$/))
  await sleep(2200)
  seen.push(`tasks: ${[...document.querySelectorAll('.calendar-group h3')].map((h) => h.textContent.trim()).join(' | ')}`)

  await say('Adding a Google account asks for everything at once')
  await click(inSheet(/^\s*Accounts$/))
  await sleep(500)
  await click([...document.querySelectorAll('.accounts > button.primary')].find((b) => /Add account/.test(b.textContent)))
  await sleep(500)
  const email = 'mila@gmail.com'
  for (let i = 1; i <= email.length; i++) (setValue($('input[type=email]'), email.slice(0, i)), await sleep(40))
  await click(inSheet(/^Continue$/))
  await until('the provider', () => inSheet(/Continue with Google/))
  await click(inSheet(/Continue with Google/))
  const asked = await consent()
  seen.push(`consent: ${asked.provider} ${asked.email} asked for ${asked.scopes.join(', ')}`)
  await until('the account’s settings', () => $('.account-settings'))
  await sleep(2000)
  await say('')
  return seen
}

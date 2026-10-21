// A work account whose admin approved mail but not the mailbox's settings: the account's settings list what Microsoft
// allows, the auto-reply says it isn't allowed, and its Ask button asks for it. The demo can't sign in to
// Microsoft, so the page's requests for that account are answered here, as the server would answer them.
async ({ sleep, $, say, press, keydown, setValue, pointAt, click }) => {
  const seen = []
  const work = { id: 'work', kind: 'microsoft', name: 'Mila Krause', email: 'mila@fieldwork.de' }
  const allowed = { send: true, settings: false, pictures: false, profiles: false }
  const asked = []
  let signedIn = false
  let waiting = 0

  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const real = window.fetch.bind(window)
  window.fetch = async (url, init = {}) => {
    const path = String(url).replace(/^\/api\//, '').split('?')[0]
    const query = new URLSearchParams(String(url).split('?')[1] ?? '')
    const method = init.method ?? 'GET'
    if (method === 'POST' && path === 'discover' && JSON.parse(init.body).email === work.email) return json({ kind: 'microsoft' })
    if (method === 'POST' && path === 'oauth') {
      asked.push(JSON.parse(init.body))
      waiting = 2
      return json({ state: 'demo', url: 'https://login.microsoftonline.com/' })
    }
    if (path === 'oauth/demo') {
      if (--waiting > 0) return json({ status: 'waiting' })
      const ask = asked.at(-1).ask
      if (ask) for (const id of ask) if (id === 'settings') allowed.settings = true
      signedIn = true
      return json({ status: 'done', accountId: work.id })
    }
    if (path === 'accounts' && method === 'GET') {
      const accounts = await (await real(url, init)).json()
      return json(signedIn ? [...accounts, work] : accounts)
    }
    if (path === `accounts/${work.id}/permissions`) {
      return json([
        { id: 'send', what: 'Send mail', scopes: ['https://graph.microsoft.com/Mail.Send'], admin: false, granted: allowed.send },
        { id: 'settings', what: 'Change the auto-reply and filters', scopes: ['https://graph.microsoft.com/MailboxSettings.ReadWrite', 'https://graph.microsoft.com/Mail.ReadBasic'], admin: false, granted: allowed.settings },
        { id: 'pictures', what: 'Show colleagues’ pictures', scopes: ['https://graph.microsoft.com/ProfilePhoto.Read.All'], admin: true, granted: allowed.pictures },
        { id: 'profiles', what: 'Show colleagues’ titles and departments', scopes: ['https://graph.microsoft.com/User.Read.All'], admin: true, granted: allowed.profiles },
      ])
    }
    if (path === 'autoreply' && query.get('account') === work.id) {
      return json({ error: 'Microsoft hasn’t allowed Dispatch to see or change this mailbox’s settings.', access: 'microsoft', permission: 'settings' }, 403)
    }
    return real(url, init)
  }

  // Buttons in the accounts sheet, not the sidebar's beneath it.
  const inSheet = (re) => [...document.querySelectorAll('.sheet button')].find((b) => re.test(b.textContent))
  const list = () => [...document.querySelectorAll('.permissions li')].map((li) => `${li.className === 'granted' ? '✓' : '✗'} ${li.textContent.trim()}`)

  await say('Adding a work account whose admin approved mail, not everything', 2000)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(700)
  await click(inSheet(/^\s*Accounts$/))
  await click(inSheet(/Add account/))
  await sleep(400)
  // An email field has no caret for typeIn to type at.
  for (let i = 1; i <= work.email.length; i++) (setValue($('input[type=email]'), work.email.slice(0, i)), await sleep(45))
  await click(inSheet(/^Continue$/))
  await sleep(900)
  await say('Microsoft refuses the whole request, so Dispatch signs in for mail alone', 1400)
  await click(inSheet(/Continue with Microsoft/))
  await sleep(3500)
  seen.push(`settings for: ${$('.account-settings h2')?.textContent}`)
  await say('The account’s settings list what Microsoft allows')
  $('.permissions')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  await sleep(2400)
  seen.push(`permissions: ${list().join(' | ')}`)
  await say('Mail and sending work; the auto-reply wasn’t approved', 2400)
  await say('Hovering one names its exact scopes')
  const settingsRow = [...document.querySelectorAll('.permissions li')].find((li) => /auto-reply/.test(li.textContent))
  await pointAt(settingsRow.querySelector('span'))
  settingsRow.querySelector('span').dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
  await sleep(1200)
  seen.push(`tip: ${$('.tooltip')?.textContent ?? 'none'}`)
  await sleep(1800)
  settingsRow.querySelector('span').dispatchEvent(new PointerEvent('pointerout', { bubbles: true }))

  await say('Trying the auto-reply says so, as a server without one would')
  await click(inSheet(/Auto-reply…/))
  await sleep(1600)
  seen.push(`auto-reply: ${$('.sheet .error')?.textContent} / ${inSheet(/Sign in to Microsoft again/) ? 'offers to sign in again' : 'no offer'}`)
  await sleep(2400)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)

  await say('Once the admin approves it, Ask beside it asks again')
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(700)
  await click(inSheet(/^\s*Accounts$/))
  await click(inSheet(/mila@fieldwork\.de/))
  await sleep(600)
  $('.permissions')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  await sleep(900)
  seen.push(`buttons: ${[...document.querySelectorAll('.permissions button')].map((b) => b.textContent).join(' | ')}`)
  const settingsAsk = [...document.querySelectorAll('.permissions li')].find((li) => /auto-reply/.test(li.textContent)).querySelector('button')
  await click(settingsAsk)
  seen.push(`asked for: ${JSON.stringify(asked.at(-1))}`)
  await sleep(3200)
  seen.push(`permissions now: ${list().join(' | ')}`)
  await say('Now it may change the auto-reply and filters', 2600)
  await say('Pictures stay with the admin, who allows them apart', 2600)
  await say('')
  return seen
}

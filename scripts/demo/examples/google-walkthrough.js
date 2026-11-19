// Walkthrough for Google's OAuth verification: each permission Dispatch asks of a Google account, and what it does with
// it, in the order the consent screen lists them. The consent screen itself is Google's, and recorded apart.
// Run with PROVIDERS=1, against the Google stand-ins in scripts/demo/providers/. The consent screen is Google's own, recorded apart.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, pointAt, setValue, button, row, field, top, act, savedContacts }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const texts = (selector) => [...document.querySelectorAll(selector)].map((n) => n.textContent.trim())
  const named = (re) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent) || re.test(b.getAttribute('aria-label') ?? ''))
  const inSheet = (re) => [...document.querySelectorAll('.sheet button')].find((b) => re.test(b.textContent))
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}; on screen: ${$('.sheet')?.textContent.replace(/\s+/g, ' ').slice(-400)}`)
  }
  // A callout in the Tour's manner: the thing is ringed in the accent color, and a card with an arrow to it names the
  // permission, in the accent color too, and what Dispatch does with it.
  let callout = null
  const unmark = () => (callout?.remove(), (callout = null))
  const mark = (el, scopes, what, hold = 4200) =>
    act(async () => {
      unmark()
      const at = el.getBoundingClientRect()
      const css = getComputedStyle(document.documentElement)
      const get = (name) => css.getPropertyValue(name).trim()
      const accent = get('--accent')
      const make = (tag, style, text = '') => {
        const node = document.createElement(tag)
        for (const [name, value] of Object.entries(style)) node.style[name] = value
        node.textContent = text
        return node
      }
      const W = 380
      const GAP = 54
      const H = 60 + scopes.length * 26 + Math.ceil(what.length / 46) * 22
      // A tall thing, a panel beside the mail, has the card to its side, the arrow pointing across.
      const aside = at.height > innerHeight * 0.5 && at.left > W + GAP + 40
      const below = at.bottom + GAP + H < innerHeight
      const left = aside ? at.left - 6 - GAP - W : Math.min(Math.max(at.left + at.width / 2 - W / 2, 16), innerWidth - W - 16)
      const top = aside ? at.top + 90 : below ? at.bottom + 6 + GAP : Math.max(at.top - 6 - GAP - H, 16)
      callout = make('div', { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '99990', opacity: '0', transition: 'opacity .3s' })
      const ring = make('div', { position: 'absolute', left: `${at.left - 6}px`, top: `${at.top - 6}px`, width: `${at.width + 12}px`, height: `${at.height + 12}px`, borderRadius: '12px', boxShadow: `0 0 0 3px ${accent}, 0 0 0 200vmax rgba(8, 12, 20, 0.45)` })
      const card = make('div', { position: 'absolute', left: `${left}px`, top: `${top}px`, width: `${W}px`, boxSizing: 'border-box', padding: '16px 20px 18px', borderRadius: '14px', background: get('--raised'), boxShadow: '0 24px 64px rgba(0, 0, 0, 0.35)', borderLeft: `5px solid ${accent}` })
      card.append(
        make('div', { font: `800 11px/1 ${get('--font-display')}`, letterSpacing: '0.09em', textTransform: 'uppercase', color: accent, opacity: '0.8' }, 'Google permission in use'),
        ...scopes.map((x) => make('div', { marginTop: '8px', font: `800 15px/1.35 ${get('--font-display')}`, color: accent, wordBreak: 'break-all' }, x)),
        make('div', { marginTop: '10px', font: `500 15px/1.5 ${get('--font')}`, color: get('--fg') }, what),
      )
      // The arrow runs from the card to the ring, in the accent color: a line, and a head where it lands.
      const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      if (aside) {
        arrow.setAttribute('width', String(GAP + 4))
        arrow.setAttribute('height', '28')
        arrow.style.cssText = `position:absolute;left:${left + W}px;top:${top + 28}px;overflow:visible;filter:drop-shadow(0 2px 3px rgba(0,0,0,.3))`
        arrow.innerHTML = `<g fill="none" stroke="${accent}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 14H${GAP - 2}"/><path d="M${GAP - 14} 4L${GAP - 2} 14L${GAP - 14} 24"/></g>`
      } else {
        const x = Math.min(Math.max(at.left + at.width / 2, left + 28), left + W - 28)
        arrow.setAttribute('width', '28')
        arrow.setAttribute('height', String(GAP + 4))
        arrow.style.cssText = `position:absolute;left:${x - 14}px;top:${below ? at.bottom + 5 : top + H - 2}px;overflow:visible;filter:drop-shadow(0 2px 3px rgba(0,0,0,.3))`
        const [y1, y2] = below ? [GAP + 2, 6] : [2, GAP - 2]
        const back = below ? 12 : -12
        arrow.innerHTML = `<g fill="none" stroke="${accent}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path d="M14 ${y1}V${y2}"/><path d="M4 ${y2 + back}L14 ${y2}L24 ${y2 + back}"/></g>`
      }
      callout.append(ring, arrow, card)
      document.documentElement.append(callout)
      await sleep(30)
      callout.style.opacity = '1'
      await sleep(hold)
      callout.style.opacity = '0'
      await sleep(350)
      unmark()
    })()
  // A message opens over the list; Esc goes back to it.
  const open = async (re) => {
    if (!row(re)) (await press('Esc', () => key('Escape')), await until('the list', () => row(re)))
    await click(row(re))
  }
  const palette = async (command, choose) => {
    await press('⌘K', () => key('k', { metaKey: true }))
    await sleep(500)
    await typeIn($('.palette-input input'), command, 80)
    await sleep(400)
    await press('↵', () => keyHere('Enter'))
    await sleep(700)
  }

  await say('Dispatch: a mail client for Mac. Here is what it does with each Google permission', 3600)

  // 1. Signing in. The page's requests for it are answered here: the browser, and Google's page in it, never open.
  const real = window.fetch.bind(window)
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  window.fetch = async (url, init = {}) => {
    const path = String(url).replace(/^\/api\//, '').split('?')[0]
    if ((init.method ?? 'GET') === 'POST' && path === 'discover' && JSON.parse(init.body).email.endsWith('@gmail.com')) return json({ kind: 'google' })
    if ((init.method ?? 'GET') === 'POST' && path === 'oauth') return json({ state: 'demo', url: 'https://accounts.google.com/' })
    if (path === 'oauth/demo') return json({ status: 'waiting' })
    return real(url, init)
  }
  await say('Signing in: type a Gmail address in Add account')
  await press('⌘,', () => key(',', { metaKey: true }))
  await sleep(700)
  await click(inSheet(/^\s*Accounts$/))
  await click(inSheet(/Add account/))
  await sleep(400)
  const address = 'you@gmail.com'
  for (let i = 1; i <= address.length; i++) (setValue($('input[type=email]'), address.slice(0, i)), await sleep(60))
  await click(inSheet(/^Continue$/))
  await sleep(900)
  seen.push(`sign-in step: ${$('.sheet')?.textContent.replace(/\s+/g, ' ').slice(0, 160)}`)
  await say('Dispatch never sees the password: Google signs the person in, in their browser', 3200)
  await click(inSheet(/Continue with Google/))
  await sleep(1200)
  seen.push(`waiting: ${$('.sheet .spinner') ? 'spinner shown' : 'no spinner'}`)
  await say('Google’s consent screen opens there, listing the permissions below (recorded separately)', 4200)
  window.fetch = real
  await press('Esc', () => key('Escape'))
  await sleep(600)

  // 2. The account's permissions, as Settings lists them, each with its scopes on hover.
  await say('Once allowed, the account’s settings list each permission and what it covers')
  await press('⌘,', () => key(',', { metaKey: true }))
  await sleep(700)
  await click(inSheet(/^\s*Accounts$/))
  await click(inSheet(/mila@gmail\.test/))
  await until('the permissions', () => document.querySelectorAll('.permissions li').length)
  $('.permissions')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  await sleep(1200)
  seen.push(`permissions: ${[...document.querySelectorAll('.permissions li')].map((li) => `${li.className === 'granted' ? '✓' : '✗'} ${li.textContent.trim()}`).join(' | ')}`)
  for (const li of document.querySelectorAll('.permissions li')) {
    const label = li.querySelector('span')
    await pointAt(label)
    await sleep(1500)
    seen.push(`scopes of “${label.textContent.trim()}”: ${$('.tooltip')?.textContent ?? 'none'}`)
  }
  await pointAt(null)
  await press('Esc', () => key('Escape'))
  await sleep(700)

  // 3. https://mail.google.com/ : reading, organising and sending mail.
  await say('')
  await until('the inbox', () => row(/Northwind kickoff/))
  seen.push(`inbox: ${texts('.list-row .subject').join('; ')}`)
  await mark(row(/Contract draft/), ['https://mail.google.com/'], 'Dispatch reads the account’s mail over IMAP, as any mail app does.', 4200)
  await click(row(/Contract draft/))
  await sleep(1200)
  await press('S', () => key('s'))
  await sleep(500)
  await say('Starring, labelling and archiving change the mailbox itself', 2800)
  await press('E', () => key('e'))
  await sleep(1000)
  await open(/Northwind kickoff/)
  await sleep(1000)
  await press('R', () => key('r'))
  await sleep(900)
  await typeIn(top(), 'Hi Anna, see you at 14:00. I will bring questions.', 30)
  await mark($('.composer'), ['https://mail.google.com/'], 'A reply goes out through Gmail’s SMTP server, from the account.', 4200)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(7000)
  seen.push(`composer after send: ${$('.composer') ? 'still open' : 'closed'}`)

  // 4. gmail.settings.basic: the auto-reply, filters and signatures.
  await palette('Auto-reply')
  await until('the auto-reply', () => document.querySelector('.sheet textarea'))
  await mark($('.sheet'), ['https://www.googleapis.com/auth/gmail.settings.basic'], 'Dispatch reads the account’s Gmail auto-reply, and saves changes to it when asked.', 4800)
  await click($('.sheet input[type=checkbox]'))
  await sleep(400)
  await typeIn($('.sheet input:not([type])'), 'Out of office', 60)
  await typeIn($('.sheet textarea'), 'I am away until Monday and will answer then.', 25)
  await click(inSheet(/^Save/))
  await sleep(2000)
  seen.push(`auto-reply saved: ${$('.sheet') ? 'sheet still open' : 'closed'}`)
  await say('Saved to Gmail’s settings', 1800)
  await press('Esc', () => key('Escape'))
  await sleep(500)
  await palette('New filter')
  await until('the filter form', () => document.querySelector('.filter-edit'))
  await mark($('.sheet'), ['https://www.googleapis.com/auth/gmail.settings.basic'], 'A filter is created in Gmail, which applies it to new mail, also while Dispatch is closed.', 4800)
  await typeIn($('.filter-edit input'), 'mia@studio-mf.test', 55)
  const archive = [...document.querySelectorAll('.filter-edit label.check')].find((l) => /Archive it/.test(l.textContent))
  await click(archive.querySelector('input'))
  inSheet(/^Add filter$/).scrollIntoView({ block: 'center' })
  await sleep(300)
  await click(inSheet(/^Add filter$/))
  await sleep(2000)
  await palette('Filters')
  await until('the filters', () => document.querySelector('.filters li'))
  seen.push(`filters: ${texts('.filters li span:first-child').join(' | ')}`)
  await mark($('.filters'), ['https://www.googleapis.com/auth/gmail.settings.basic'], 'The account’s Gmail filters are listed here, and can be changed or deleted.', 4200)
  await press('Esc', () => key('Escape'))
  await sleep(500)
  await palette('Signatures')
  await sleep(900)
  await mark($('.sheet'), ['https://www.googleapis.com/auth/gmail.settings.basic'], 'The signature is the account’s Gmail signature; a change in either is kept in both.', 4800)
  await press('Esc', () => key('Escape'))
  await sleep(500)

  // 5. Contacts: pictures and who people are.
  await say('')
  await open(/Northwind kickoff/)
  await sleep(1500)
  seen.push(`person panel (saved contact): ${$('aside.person')?.textContent.replace(/\s+/g, ' ').slice(0, 200) ?? 'none'}`)
  await mark($('aside.person'), ['https://www.googleapis.com/auth/contacts.readonly'], 'A saved contact’s picture, name, organisation and title, shown beside their mail. Read only.', 5200)
  await open(/Team offsite in May/)
  await sleep(1500)
  seen.push(`person panel (other contact): ${$('aside.person')?.textContent.replace(/\s+/g, ' ').slice(0, 200) ?? 'none'}`)
  await mark($('aside.person'), ['https://www.googleapis.com/auth/contacts.other.readonly'], 'People the account has mailed but not saved: their picture and name. Read only.', 5200)
  await press('Esc', () => key('Escape'))
  await sleep(600)
  await mark(row(/Northwind kickoff/).querySelector('img') ?? row(/Northwind kickoff/), ['contacts.readonly', 'contacts.other.readonly'], 'The same pictures stand in for senders in the message list.', 4200)

  // 5b. https://www.googleapis.com/auth/contacts : saving someone to the account's contacts.
  await press('Esc', () => key('Escape'))
  await open(/Invoice for October/)
  await until('Mia in the panel', () => $('aside.person h2')?.textContent === 'Mia Fischer')
  await sleep(1000)
  await press('.', () => key('.'))
  await until('the menu', () => document.querySelector('.context-menu button'))
  await sleep(700)
  seen.push(`menu for Mia: ${texts('.context-menu button').join(' | ')}`)
  await mark([...document.querySelectorAll('.context-menu button')].find((b) => b.textContent.startsWith('Save Mia')), ['https://www.googleapis.com/auth/contacts'], 'Only when asked: Save to contacts adds the person to the account’s Google contacts.', 4800)
  await click([...document.querySelectorAll('.context-menu button')].find((b) => b.textContent.startsWith('Save Mia')))
  await until('the saved toast', () => ($('[role=status]')?.textContent ?? '').startsWith('Saved'))
  seen.push(`toast: ${$('[role=status]')?.textContent.trim()}`)
  await say('Saved to Google Contacts', 2200)
  await say('')
  await press('Esc', () => key('Escape'))
  await sleep(500)

  // 6. Calendars.
  await palette('Manage calendars')
  // They show by themselves where the account allows them.
  await until('the calendars sheet', () => $('.sheet .calendars .source-row') || inSheet(/Access its calendars/))
  if (inSheet(/Access its calendars/)) await click(inSheet(/Access its calendars/))
  await until('the calendars', () => document.querySelectorAll('.sheet .calendars .source-row, .sheet li').length > 0)
  await sleep(1400)
  seen.push(`calendars: ${$('.sheet')?.textContent.replace(/\s+/g, ' ').slice(0, 200)}`)
  await mark($('.sheet'), ['https://www.googleapis.com/auth/calendar.calendarlist.readonly'], 'The calendars in the account’s Google calendar list, which can be shown or hidden.', 4800)
  await press('Esc', () => key('Escape'))
  await sleep(500)
  await press('G C', () => (key('g'), key('c')))
  await until('the week', () => document.querySelector('.week .event'))
  seen.push(`week: ${texts('.week .event-title').join(', ')}`)
  await mark($('.week'), ['https://www.googleapis.com/auth/calendar.events'], 'The events of those calendars, each in its Google color. Dispatch only reads them for now.', 5200)
  await press('⌘3', () => key('3', { metaKey: true }))
  await until('the agenda', () => document.querySelector('.agenda-row'))
  seen.push(`agenda: ${texts('.agenda-row .agenda-what').join(', ')}`)
  await say('Changes follow through Google’s sync tokens, so only what changed is fetched', 3200)
  await press('Esc', () => key('Escape'))
  await sleep(600)

  // 7. Tasks: the account's Google Tasks.
  await say('')
  await press('G K', () => (key('g'), key('k')))
  await until('the tasks', () => document.querySelector('.tasks-view'))
  await sleep(800)
  await click(named(/^Manage task lists$/))
  // They show by themselves where the account allows them.
  await until('the lists or the offer', () => $('input[aria-label="Show My Tasks"]') || named(/Access its tasks/))
  if (named(/Access its tasks/)) await click(named(/Access its tasks/))
  await until('the lists', () => $('input[aria-label="Show My Tasks"]'))
  await sleep(1000)
  await press('Esc', () => key('Escape'))
  await sleep(800)
  await until('the tasks listed', () => document.querySelectorAll('.tasks-list .task .task-title').length >= 1)
  seen.push(`tasks: ${texts('.tasks-list .task .task-title').join(' | ')}`)
  await mark($('.tasks-list .task'), ['https://www.googleapis.com/auth/tasks'], 'The account’s Google Tasks lists and their tasks, shown beside the mail and the calendar. Dispatch changes them when a task is made, ticked off or edited.', 5600)
  await click([...document.querySelectorAll('.sidebar .item')].find((b) => b.querySelector('.name')?.textContent === 'Inbox'))
  await until('the inbox', () => row(/Northwind kickoff/))
  await open(/Northwind kickoff/)
  await sleep(1000)
  await press('T', () => key('t'))
  await until('the task line', () => $('.quick-task input'))
  await sleep(600)
  await typeIn($('.quick-task input'), 'Bring questions to the kickoff', 40)
  await mark($('.quick-task'), ['https://www.googleapis.com/auth/tasks'], 'T makes a task from the mail; it is saved in the account’s Google Tasks, linked to the message.', 5200)
  await press('↵', () => keydown($('.quick-task input'), 'Enter'))
  await sleep(1800)
  await press('G K', () => (key('g'), key('k')))
  await until('the tasks', () => document.querySelector('.tasks-view'))
  await press('⌘4', () => key('4', { metaKey: true }))
  await sleep(1600)
  seen.push(`task lists after T: ${texts('.tasks-list .task .task-title').join(' | ')}`)
  await say('The new task is in Google Tasks too', 2600)
  await press('Esc', () => key('Escape'))
  await sleep(600)

  await say('Dispatch keeps all of this on the Mac; Google’s data goes nowhere else', 3800)
  seen.push(`saved at Google: ${(await savedContacts()).map((c) => `${c.name} <${c.email}>`).join('; ')}`)
  await say('')
  return seen
}

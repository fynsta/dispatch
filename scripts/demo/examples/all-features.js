// A tour of everything Dispatch does, on two accounts (Google and Microsoft), from the first run: signing in asks for
// every permission at once, and what comes back is what the tour shows. The app's own first-run tour is kept out of it. The window dims around what each stop is about, as the app's own tour does, and a card says what
// it is. Run with PROVIDERS=1, against the stand-ins in scripts/demo/providers/.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, pointAt, setValue, row, field, top, act, button, consent, drag, pickFiles }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const texts = (selector) => [...document.querySelectorAll(selector)].map((n) => n.textContent.trim())
  const inSheet = (re) => [...document.querySelectorAll('.sheet button')].find((b) => re.test(b.textContent))
  const named = (re) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent) || re.test(b.getAttribute('aria-label') ?? ''))
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  // The tour: the app's own look (Tour.tsx, styles.css), one overlay that moves from stop to stop within a chapter.
  const CHAPTERS = ['Welcome', 'Reading', 'Buttons', 'Every kind of mail', 'Accounts', 'Writing', 'Search', 'Organizing', 'Layouts', 'People', 'Calendar', 'Tasks', 'Feeds', 'AI', 'Commands', 'Settings']
  let chapterAt = 0
  let overlay = null
  const PAD = 6
  const spot = (el, title, text, hold = 3600) =>
    act(async () => {
      const r = el.getBoundingClientRect()
      const box = { left: r.left - PAD, top: r.top - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD }
      const fresh = !overlay
      if (fresh) {
        overlay = document.createElement('div')
        overlay.className = 'tour demo-spot'
        overlay.style.zIndex = '99990'
        // Outside the app's own element, it takes the app's type: the card's words are the app's.
        const type = getComputedStyle($('.app') ?? document.body)
        Object.assign(overlay.style, { fontFamily: type.fontFamily, fontSize: type.fontSize, color: type.color, lineHeight: type.lineHeight })
        overlay.style.opacity = '0'
        overlay.style.transition = 'opacity .3s'
        overlay.innerHTML = `<div class="tour-hole"></div><svg class="tour-pointer" width="26" height="26" viewBox="0 0 24 24"><circle class="tap" cx="4" cy="2" r="9"/><path d="M4 2l16 10-7 1.5L9.5 21z"/></svg><div class="tour-card" style="pointer-events:none"><div class="muted small"></div><h3></h3><p></p></div>`
        document.documentElement.append(overlay)
      }
      const hole = overlay.querySelector('.tour-hole')
      const card = overlay.querySelector('.tour-card')
      const pointer = overlay.querySelector('.tour-pointer')
      overlay.querySelector('.muted').textContent = `${chapterAt + 1} of ${CHAPTERS.length} · ${CHAPTERS[chapterAt]}`
      card.querySelector('h3').textContent = title
      card.querySelector('p').textContent = text
      Object.assign(hole.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` })
      Object.assign(pointer.style, { left: `${box.left + box.width / 2}px`, top: `${box.top + Math.min(box.height / 2 + 4, box.height - 8)}px` })
      const { width, height } = card.getBoundingClientRect()
      const left = Math.min(Math.max(16, box.left + box.width / 2 - width / 2), innerWidth - width - 16)
      const top = box.top + box.height + 14 + height < innerHeight - 16 ? box.top + box.height + 14 : box.top - 14 - height > 16 ? box.top - 14 - height : Math.max(16, box.top + box.height - height - 14)
      Object.assign(card.style, { left: `${left}px`, top: `${top}px` })
      await sleep(30)
      overlay.style.opacity = '1'
      await sleep(hold)
    })()
  const unspot = act(async () => {
    if (!overlay) return
    overlay.style.opacity = '0'
    await sleep(350)
    overlay.remove()
    overlay = null
  })
  // A chapter that fails is noted and the film goes on, from a clean screen.
  async function chapter(name, run) {
    chapterAt = CHAPTERS.indexOf(name)
    await unspot()
    for (const el of [document.scrollingElement, document.body, $('#root'), $('.app')]) if (el?.scrollTop) el.scrollTop = 0
    try {
      await run()
    } catch (e) {
      seen.push(`CHAPTER ${name} FAILED: ${e.message}; sheet: ${$('.sheet')?.textContent.replace(/\s+/g, ' ').slice(0, 300) ?? 'none'}; rows: ${texts('.list-row .subject').length}; screen: ${document.body.innerText.replace(/\s+/g, ' ').slice(0, 300)}; html: ${document.body.innerHTML.replace(/\s+/g, ' ').slice(0, 500)}`)
    }
    await unspot()
    seen.push(`after ${name}: ${document.body.innerText.length} characters on screen, ${document.querySelectorAll('.list-row').length} rows, ${location.pathname}${location.search ? "?" : ""}${location.hash}, loaded ${Math.round(performance.now() / 1000)} s ago`)
    for (let i = 0; i < 3 && ($('.sheet') || $('.palette-input') || $('.composer')); i++) (await press('Esc', () => keyHere('Escape')), await sleep(400))
  }
  const palette = async (command) => {
    await press('⌘K', () => key('k', { metaKey: true }))
    await sleep(500)
    await typeIn($('.palette-input input'), command, 70)
    await sleep(500)
    await press('↵', () => keyHere('Enter'))
    await sleep(800)
  }
  const goInbox = async () => {
    await press('G I', () => (key('g'), key('i')))
    await sleep(900)
    if (!row(/Northwind kickoff/)) (await click(sideItem('Inbox')), await sleep(900))
  }
  const open = async (re) => {
    if (!row(re)) (await press('Esc', () => key('Escape')), await until('the list', () => row(re)))
    await click(row(re))
    await sleep(900)
  }
  const sideItem = (name) => [...document.querySelectorAll('.sidebar .item')].find((b) => b.querySelector('.name')?.textContent === name)

  // Signing in, as a person does: the page's lookup of the address is answered here (the test addresses are no real
  // Gmail or Outlook), and the rest is the app's, up to the provider's consent screen, which the stand-ins show.
  const real = window.fetch.bind(window)
  window.fetch = async (url, init = {}) => {
    const path = String(url).replace(/^\/api\//, '').split('?')[0]
    if ((init.method ?? 'GET') === 'POST' && path === 'discover') {
      const email = JSON.parse(init.body).email
      if (email.endsWith('@gmail.test')) return new Response(JSON.stringify({ kind: 'google' }), { status: 200, headers: { 'content-type': 'application/json' } })
      if (email.endsWith('@fieldwork.test')) return new Response(JSON.stringify({ kind: 'microsoft' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return real(url, init)
  }
  // The app's own first-run tour stays out of sight; the tour here is the one drawn by `spot`.
  const hide = document.createElement('style')
  hide.textContent = '.tour:not(.demo-spot) { display: none !important }'
  document.head.append(hide)
  const typeAddress = async (input, address) => {
    for (let i = 1; i <= address.length; i++) (setValue(input, address.slice(0, i)), await sleep(55))
  }

  window.addEventListener('error', (e) => seen.push(`PAGE ERROR: ${e.message} at ${e.error?.stack?.split("\n").slice(1, 4).join(" | ")}`))
  window.addEventListener('unhandledrejection', (e) => seen.push(`PAGE REJECTION: ${e.reason?.message ?? e.reason}`))
  const logged = console.error
  console.error = (...args) => (seen.push(`console.error: ${args.map((x) => x?.message ?? String(x)).join(' ').slice(0, 300)}`), logged(...args))
  // The buttons above a conversation, each with what it does; the key is the button's own tooltip.
  const WHAT = [
    [/^Back to/, 'Back to the list.'],
    [/^Done$/, 'Out of the inbox into Done. Nothing is deleted.'],
    [/^Delete$/, 'Into Trash. Z brings it back.'],
    [/^Snooze$/, 'Hides it until the day and time you pick.'],
    [/^Star$/, 'Marks it to find again; Starred collects them.'],
    [/^Task$/, 'Makes a task linked to this conversation.'],
    [/^Mark (un)?read$/, 'Brings it back as unread.'],
    [/^Move to folder$/, 'Files it in any folder of the account.'],
    [/^Label$/, 'Gmail labels, as many as you like.'],
    [/^(Spam|Not spam)/, 'Reports it as spam, or takes it back.'],
    [/^Reply$/, 'Answers the sender, with the conversation quoted.'],
    [/^Reply all$/, 'Answers everyone on the message.'],
    [/^Forward$/, 'Sends it on, with its files.'],
    [/^Mute$/, 'Silences the thread: new replies skip the inbox.'],
    [/^Previous$/, 'The conversation above in the list.'],
    [/^Next$/, 'The conversation below in the list.'],
    [/^(Hide|Show) person$/, 'The panel about the sender: picture, organisation, past mail.'],
    [/^Search$/, 'Searches all mail; / does it from anywhere.'],
    [/^Commands$/, 'Every command, folder and setting by its name.'],
    [/^Compose$/, 'A new message, from any account.'],
  ]

  // The buttons beside Send in the composer.
  const SEND = [
    [/^Send/, 'Sends it, with five seconds to Undo.'],
    [/^Later/, 'Sends it at a time you pick, also while the Mac sleeps.'],
    [/^(Remind|Back in)/, 'Brings it back to the inbox if nobody has answered by then.'],
    [/^Attach/, 'Adds files, or drop them on the window; large ones upload while you write.'],
    [/^Key$/, 'Attaches your public key, for people whose apps don’t read it from the mail.'],
    [/^Template/, 'Saves the message as a template, to start others from with ;.'],
    [/^(Dictate|Stop dictating)/, 'Writes what you say, on this Mac.'],
    [/^Write with AI/, 'Drafts or rewrites with the provider you chose.'],
    [/^(Signed|Unsigned)/, 'Signs it with your key, so people can tell it is yours.'],
    [/^Password/, 'Protects the files with a password, for people encryption can’t reach.'],
    [/^(Encrypted|Not encrypted)/, 'Encrypts it, so only its recipients can read it.'],
    [/^Discard/, 'Throws the draft away.'],
  ]

  await say('Dispatch: a keyboard-first mail client for Mac. A tour of everything it does', 3400)

  await chapter('Welcome', async () => {
    await until('the welcome', () => $('.welcome-field input'))
    await say('The first run asks for an address, and nothing else', 1400)
    await typeAddress($('.welcome-field input'), 'mila@gmail.test')
    await click($('.welcome-field .go'))
    await until('Google', () => button(/Continue with Google/))
    await sleep(900)
    await say('Google signs the person in, in their browser: Dispatch never sees the password', 2600)
    await click(button(/Continue with Google/))
    const asked = await consent()
    seen.push(`first sign-in asked for: ${asked.scopes.map((x) => x.replace('https://www.googleapis.com/auth/', '')).join(', ')}`)
    await say('Everything Dispatch can do with the account is asked for once, on one page, and each can be unticked', 2600)
    await until('the inbox', () => row(/Northwind kickoff/), 40000)
    await sleep(900)
    // The app's own tour starts with the first inbox, out of sight here (see the style above); this one takes its place.
    await until('the first tour', () => $('.tour:not(.demo-spot) button.link'), 5000).catch(() => {})
    $('.tour:not(.demo-spot) button.link')?.click()
    await say('')
    seen.push(`inbox: ${texts('.list-row .subject').join('; ')}`)
    await spot($('.sidebar'), 'Everything on one side', 'Your accounts, their folders and labels, then the calendar, Tasks, People and your feeds. All of it stays on this Mac.', 4200)
    await spot($('.list'), 'One list for your mail', 'Conversations, newest first. Unread ones are bold; the number is how many messages are in it, and the picture comes from the sender’s contact.', 4400)
    await spot($('.hints'), 'Keys at hand', 'Almost everything has a key, and these stay down here. ? lists every one, and Settings → Shortcuts changes them.', 4200)
    await unspot()
    await say('A Microsoft account is added the same way', 2400)
    await press('⌘,', () => key(',', { metaKey: true }))
    await sleep(700)
    await click(inSheet(/^\s*Accounts$/))
    await click(inSheet(/Add account/))
    await sleep(400)
    await typeAddress($('input[type=email]'), 'mila@fieldwork.test')
    await click(inSheet(/^Continue$/))
    await until('the provider', () => inSheet(/Continue with Microsoft/))
    await click(inSheet(/Continue with Microsoft/))
    const second = await consent()
    seen.push(`Microsoft asked for ${second.scopes.length} scope(s)`)
    await until('the account', () => $('.sheet')?.textContent.includes('mila@fieldwork.test'))
    await sleep(900)
    await press('Esc', () => key('Escape'))
    await sleep(600)
    await say('')
    window.fetch = real
  })

  await chapter('Reading', async () => {
    await say('J and K move, ↵ opens', 600)
    await press('J', () => key('j'))
    await press('K', () => key('k'))
    await spot(row(/Northwind kickoff/), 'Move with J and K', 'Open a conversation with ↵ and go back with U. Nothing needs the mouse.', 3400)
    await unspot()
    await open(/Northwind kickoff/)
    await until('the messages', () => document.querySelectorAll('.reader .reader-message').length >= 3)
    seen.push(`conversation: ${document.querySelectorAll('.reader .reader-message').length} messages, ${document.querySelectorAll('.reader .reader-message.folded').length} folded`)
    await spot($('.reader'), 'A conversation on one page', 'All four messages of the thread. The latest is open, the earlier ones fold into a line each; click one, or press O, to open or fold them all.', 5200)
    const folded = $('.reader .reader-message.folded')
    if (folded) await spot(folded, 'An earlier message', 'Who wrote it, when, and the first words. Clicking opens it where it is.', 3600)
    await unspot()
    await press('O', () => key('o'))
    await sleep(900)
    const trimmed = $('.reader .trimmed')
    if (trimmed) {
      await spot(trimmed, 'Quoted replies behind •••', 'What a reply quotes of earlier mail is hidden, so each message shows only what is new. Click ••• to read the quote.', 4400)
      await unspot()
      await click(trimmed)
      await sleep(1200)
    }
    await spot($('aside.person'), 'Who is writing', 'Beside every message: the person’s picture, organisation, their earlier conversations and the files they sent, and the events you share. I opens and closes it.', 6200)
    await unspot()
    await press('U', () => key('u'))
    await open(/Kitchen renovation/)
    await press('S', () => key('s'))
    await say('S stars it', 1400)
    await press('E', () => key('e'))
    await say('E marks it Done: out of the inbox, nothing deleted. Z undoes it', 2200)
    await press('Z', () => key('z'))
    await sleep(900)
    await say('')
  })

  await chapter('Buttons', async () => {
    await goInbox()
    await open(/Kitchen renovation/)
    await sleep(600)
    const shown = [...document.querySelectorAll('header button[aria-label]')].filter((b) => b.getBoundingClientRect().width > 0)
    seen.push(`buttons: ${shown.map((b) => b.getAttribute('aria-label')).join(' | ')}`)
    await say('Every button above a conversation, and its key', 600)
    for (const b of shown) {
      const label = b.getAttribute('aria-label')
      const what = WHAT.find(([re]) => re.test(label))
      if (!what) continue
      const keys = (b.getAttribute('title') ?? '').replace(label, '').trim()
      await spot(b, keys ? `${label}   ${keys}` : label, what[1], 2300)
    }
    await unspot()
    await say('')
  })

  await chapter('Every kind of mail', async () => {
    await goInbox()
    await open(/Invitation: Product review/)
    await until('the invitation', () => $('.invite'))
    await spot($('.invite'), 'Invitations', 'The event, who else is going, and any clash with your calendar. Yes, Maybe or No answers the organizer, and Yes puts it in your calendar.', 5200)
    await unspot()
    await open(/Invoice for October/)
    await until('the files', () => $('.attachment'))
    await spot($('.attachment'), 'Attachments', 'Space previews one with Quick Look; right-click opens, saves or forwards it. Dispatch tells a password-protected file from the rest.', 4400)
    const all = $('.save-all')
    if (all) await spot(all, 'Save all', 'Every file of the message into one folder, numbered where names clash.', 3600)
    await unspot()
    await open(/Autumn sale/)
    await sleep(900)
    await spot($('.reader'), 'Mail as designed', 'HTML mail shows as it was made, adapted to dark mode; images from strangers wait until you allow them.', 4200)
    if ($('.unsubscribe')) await spot($('.unsubscribe'), 'Unsubscribe', 'A list offers it beside the sender, and ⌘U does it, by mail or link.', 4000)
    await unspot()
    await open(/confirm your PayPal account/)
    await until('the warning', () => $('.reader .caution'))
    seen.push(`warning: ${$('.reader .caution')?.textContent.replace(/\s+/g, ' ')}`)
    await spot($('.reader .caution'), 'A warning, before you click anything', 'The name says PayPal, but the address looks like paypal.com and is not, and replies would go somewhere else. Dispatch compares senders with the people you write to and the brands phishing borrows.', 6200)
    await unspot()
    await open(/trip to Lisbon/)
    await until('the files', () => $('.attachment'))
    await spot($('.attachment'), 'Boarding passes', 'Files show as chips under the message; Space previews one, and its right-click saves it.', 3600)
    await unspot()
    await open(/Mietvertrag/)
    await sleep(900)
    await spot($('.reader'), 'In any language', 'Mail in German reads like the rest, and the AI questions work across languages.', 3600)
    await unspot()
    const drafts = sideItem('Drafts')
    seen.push(`sidebar drafts: ${drafts?.textContent}`)
    if (drafts) await spot(drafts, 'Unsent drafts, counted', 'The number beside Drafts is how many messages wait there: for all accounts, and for each account under its own name.', 4600)
    await unspot()
    await press('G D', () => (key('g'), key('d')))
    await until('the drafts', () => row(/Contract draft/))
    await sleep(700)
    await spot(row(/Contract draft/), 'Drafts', 'A reply in progress is kept on this Mac as you write, and in Drafts once you stop. ↵ continues it.', 4200)
    await unspot()
    await goInbox()
  })

  await chapter('Accounts', async () => {
    await goInbox()
    await spot($('.sidebar'), 'As many accounts as you like', 'Gmail, Outlook and Microsoft 365, iCloud, Fastmail or any IMAP server, side by side. Each keeps its own folders, labels and colors.', 5000)
    const together = $('.sidebar-together .item')
    if (together) {
      await unspot()
      await click(together)
      await until('the list', () => row(/Northwind kickoff/))
      await sleep(600)
      await spot($('.list') ?? row(/Northwind kickoff/).parentElement, 'All accounts', 'Every account’s inbox, Drafts, Sent and Trash in one list, the account marked on each row.', 4400)
      await unspot()
    }
    seen.push(`sidebar accounts: ${texts('.sidebar .account-head').join(' | ')}`)
    const section = [...document.querySelectorAll('.sidebar-account')].find((a) => /fieldwork/.test(a.querySelector('.account-head')?.textContent ?? ''))
    const inbox = section && [...section.querySelectorAll('.item')].find((b) => b.querySelector('.name')?.textContent === 'Inbox')
    if (inbox) {
      await click(inbox)
      await until('its mail', () => row(/Pitch Night/))
      await sleep(700)
      await spot(row(/Pitch Night/), 'Each account on its own', 'The Microsoft account’s inbox: Fieldwork’s threads about the Pitch Night, the Autumn Cohort Kick-Off and the Build Days.', 5000)
      await unspot()
      await open(/Pitch Night/)
      await until('the thread', () => document.querySelectorAll('.reader .reader-message').length >= 2)
      await spot($('.reader'), 'The same on every account', 'Conversations, folding and quotes work the same, whatever the server.', 3600)
      await unspot()
    }
    await goInbox()
  })

  await chapter('Writing', async () => {
    await goInbox()
    await say('Signing and encrypting need a key of your own, made in Settings → Advanced', 2400)
    await press('⌘,', () => key(',', { metaKey: true }))
    await sleep(800)
    await click($('#settings-advanced'))
    await sleep(900)
    // Each account's keys fold away under its name; the first account's open.
    const keys = $('.account-keys')
    if (keys && !keys.open) (keys.scrollIntoView({ block: 'center', behavior: 'instant' }), await click(keys.querySelector('summary')), await sleep(600))
    const pgp = $('input[aria-label="Key file"]')?.closest('.certificate')
    pgp?.scrollIntoView({ block: 'center', behavior: 'instant' })
    await sleep(500)
    if (pgp) await spot(keys ?? pgp, 'A PGP key, or an S/MIME certificate', 'Made here, or taken from a file or the Keychain. It signs what you send and decrypts what is sent to you; keys of others are learned from their mail.', 5000)
    await unspot()
    if (button(/^Make a key$/)) {
      await click(button(/^Make a key$/))
      await until('the key', () => pgp?.querySelector('.fingerprint'), 30000)
    }
    await say('')
    await press('Esc', () => key('Escape'))
    await sleep(600)
    await open(/Northwind kickoff/)
    await press('R', () => key('r'))
    await sleep(900)
    await spot($('.composer'), 'Write in Markdown', 'Reply, forward and compose open in place. Markdown becomes formatted mail, and your signature is added for you.', 4400)
    await unspot()
    await typeIn(top(), 'Hi Anna, see you at 14:00. **I will bring questions**, and I have attached the notes.', 30)
    await sleep(500)
    const foot = [...document.querySelectorAll('.composer-foot button')].filter((b) => b.getBoundingClientRect().width > 0)
    seen.push(`composer buttons: ${foot.map((b) => (b.getAttribute('aria-label') || b.textContent).trim().replace(/\s+/g, ' ')).join(' | ')}`)
    await say('Everything beside Send', 800)
    for (const b of foot) {
      const label = (b.getAttribute('aria-label') || b.textContent).trim().replace(/\s+/g, ' ')
      const what = SEND.find(([re]) => re.test(label))
      if (!what) continue
      await spot(b, label.replace(/\s*⌘.*$/, ''), what[1], 2300)
    }
    await unspot()
    await say('')
    await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
    await until('the question', () => $('.ask'), 6000)
    seen.push(`asked: ${$('.ask')?.getAttribute('aria-label') ?? 'nothing'}`)
    await spot($('.ask') ?? $('.composer'), 'It says “attached”, but nothing is', 'Before sending, Dispatch asks. Esc goes back to writing; ↵ sends anyway.', 4800)
    await unspot()
    await press('Esc', () => keyHere('Escape'))
    await sleep(700)
    pickFiles('Notes-kickoff.pdf')
    await click([...document.querySelectorAll('.composer-foot button')].find((b) => /^Attach/.test(b.getAttribute('aria-label') ?? b.textContent)))
    await sleep(1300)
    await spot($('.composer .file-card') ?? $('.composer'), 'Attached', 'Now it sends straight away: ⌘↵, with five seconds to Undo.', 3200)
    await unspot()
    await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
    await sleep(7000)
    seen.push(`after send: composer ${$('.composer') ? 'open' : 'closed'}`)
    await press('C', () => key('c'))
    await sleep(900)
    const from = field('To')?.closest('.field')?.previousElementSibling
    if (from) await spot(from, 'Send as any account', 'The From line picks the account, and each can have more addresses and its own signature.', 3800)
    await typeIn(field('To'), 'tom', 120)
    await sleep(900)
    await spot($('.composer'), 'Names as you type', 'Addresses are suggested from your contacts and the people you write to, and from LDAP directories and CardDAV books.', 4600)
    await unspot()
    await press('Esc', () => keyHere('Escape'))
  })

  await chapter('Search', async () => {
    await goInbox()
    await press('/', () => key('/'))
    await sleep(500)
    await typeIn($('form.search input'), 'contract', 60)
    await press('↵', () => $('form.search input').form.requestSubmit())
    await until('a result', () => document.querySelector('.list-row'), 8000).catch(() => {})
    await sleep(800)
    seen.push(`search found: ${texts('.list-row .subject').join('; ')}`)
    await spot($('form.search') ?? $('.list'), 'Search that understands you', 'from:, to:, is:unread, has:attachment, before: and more, over a local index, so it is instant and works offline.', 5000)
    await unspot()
    await press('Esc', () => keyHere('Escape'))
    await sleep(600)
  })

  await chapter('Organizing', async () => {
    await goInbox()
    await open(/Contract draft/)
    await press('L', () => key('l'))
    await sleep(900)
    await spot($('.context-menu, .sheet, .palette') ?? $('.reader'), 'Labels and folders', 'L labels a Gmail conversation, V moves it to a folder; both can be dragged onto the sidebar too.', 4200)
    await unspot()
    await press('Esc', () => keyHere('Escape'))
    await sleep(500)
    await press('H', () => key('h'))
    await sleep(900)
    await spot($('.sheet, .popover, .palette') ?? $('.reader'), 'Snooze', 'H hides a conversation until the time you pick. Send later and remind-if-no-reply work the same way.', 4200)
    await unspot()
    await press('Esc', () => keyHere('Escape'))
    await sleep(500)
    await say('Mute a thread with ⇧M, block a sender, and filters sort the rest', 3000)
    await say('')
    await palette('New filter')
    // With several accounts, it asks for which one first.
    await sleep(600)
    const which = [...document.querySelectorAll('.palette-item')].find((i) => i.textContent.includes('mila@gmail.test'))
    if (which) await click(which)
    await until('the filter form', () => document.querySelector('.filter-edit'))
    await typeIn($('.filter-edit input'), 'news@shop.test', 55)
    const archive = [...document.querySelectorAll('.filter-edit label.check')].find((l) => /Archive it/.test(l.textContent))
    if (archive) await click(archive.querySelector('input'))
    inSheet(/^Add filter$/)?.scrollIntoView({ block: 'center' })
    await sleep(300)
    await click(inSheet(/^Add filter$/))
    await sleep(1800)
    await palette('Filters')
    await until('the filters', () => document.querySelector('.filters, .sheet'))
    await sleep(900)
    seen.push(`filters sheet: ${$('.sheet')?.textContent.replace(/\s+/g, ' ').slice(0, 200)}`)
    await spot($('.sheet'), 'Filters and auto-reply', 'Made here, kept in the account itself: Gmail’s filters, Microsoft’s rules or Sieve, running also while Dispatch is closed.', 4600)
  })

  await chapter('Layouts', async () => {
    await goInbox()
    for (const [name, label, text] of [
      ['right', /To the right of the list/, 'The list stays on the left and the conversation opens to its right, with the edge between them to drag.'],
      ['below', /Below the list/, 'Or below the list, for a wide screen: the list on top, the conversation under it.'],
      ['off', /In place of the list/, 'And the first layout again: the conversation takes the list’s place, and U goes back.'],
    ]) {
      await press('⌘,', () => key(',', { metaKey: true }))
      await sleep(700)
      await click(inSheet(/^\s*Appearance$/))
      await sleep(400)
      const choice = [...document.querySelectorAll('.sheet button')].find((b) => label.test(b.textContent))
      await spot(choice, name === 'off' ? 'Open mail: in place of the list' : `Open mail: ${name === 'right' ? 'to the right' : 'below'}`, 'Settings → Appearance sets where a conversation opens.', 2600)
      await unspot()
      await click(choice)
      await sleep(500)
      await press('Esc', () => key('Escape'))
      await sleep(700)
      await open(/Contract draft/)
      await sleep(900)
      await spot($('.reader'), name === 'right' ? 'Beside the list' : name === 'below' ? 'Below the list' : 'In place of the list', text, 4200)
      await unspot()
      if (name !== 'off') {
        const sashes = [...document.querySelectorAll('.sash')].filter((x) => x.getBoundingClientRect().width > 0 || x.getBoundingClientRect().height > 0)
        seen.push(`sashes (${name}): ${sashes.map((x) => x.getAttribute('aria-label') ?? x.className).join(' | ')}`)
        const between = sashes.find((x) => /list|mail|message/i.test(x.getAttribute('aria-label') ?? '')) ?? sashes[0]
        if (between) {
          // A sash has no width of its own, so the ring goes round a strip along it.
          const strip = { getBoundingClientRect: () => { const r = between.getBoundingClientRect(); return between.classList.contains('down') ? { left: r.left, top: r.top - 6, width: r.width, height: 12 } : { left: r.left - 6, top: r.top, width: 12, height: r.height } } }
          await spot(strip, 'Drag the edge to size them', 'Every panel has one: the sidebar, the list, the conversation and the person. Double-click resets it, and a panel dragged small enough folds away.', 4600)
          await unspot()
          await drag(between, name === 'below' ? 0 : [-120, 0], name === 'below' ? -80 : 0)
          await sleep(600)
          if (name === 'below') await drag(between, 0, 80)
        }
      }
      if (name === 'off') await press('U', () => key('u'))
    }
  })

  await chapter('People', async () => {
    await goInbox()
    await press('G P', () => (key('g'), key('p')))
    await until('the people', () => document.querySelector('.contact'))
    seen.push(`people: ${texts('.contact .contact-who').slice(0, 8).join(' | ')}`)
    await spot($('.contacts'), 'Everyone you write to', 'People gathered from your mail and your Google, Microsoft and CardDAV contacts: organisation and title, how much you have written, and their mail in one click.', 5000)
  })

  await chapter('Calendar', async () => {
    await palette('Manage calendars')
    await until('the calendars sheet', () => $('.sheet'))
    seen.push(`calendars after sign-in: ${$('.sheet')?.textContent.replace(/\s+/g, ' ').slice(0, 200)}`)
    if (inSheet(/Access its calendars/)) {
      await click(inSheet(/Access its calendars/))
      await until('the calendars', () => document.querySelectorAll('.sheet .calendars .source-row, .sheet li').length > 0)
      await sleep(1200)
    }
    await press('Esc', () => key('Escape'))
    await sleep(500)
    await press('G C', () => (key('g'), key('c')))
    await until('the week', () => document.querySelector('.week .event'))
    await sleep(800)
    await spot($('.week'), 'Calendar beside the mail', 'Google, Microsoft, iCloud and CalDAV calendars together, in their own colors. D, W and A switch day, week and agenda.', 5000)
    await unspot()
    await press('⌘3', () => key('3', { metaKey: true }))
    await until('the agenda', () => document.querySelector('.agenda-row'))
    await spot($('.agenda-row'), 'The agenda', 'What is coming, day by day, with the tasks that fall due.', 3800)
    await unspot()
    await press('⌘2', () => key('2', { metaKey: true }))
    await sleep(900)
    await press('B', () => key('b'))
    await sleep(900)
    const line = $('.event-edit input, .quick-event input, .sheet input')
    if (line) {
      await typeIn(line, 'Lunch with Anna tomorrow 12:30', 45)
      await spot($('.sheet') ?? line, 'Say it as you would', '“Lunch with Anna tomorrow 12:30” becomes an event. Invitations in your mail can be answered with Y, M or N, and clashes are shown.', 5000)
    }
  })

  await chapter('Tasks', async () => {
    await press('G K', () => (key('g'), key('k')))
    await until('the tasks', () => document.querySelector('.tasks-view'))
    await sleep(800)
    await until('the tasks listed', () => document.querySelectorAll('.tasks-list .task .task-title').length >= 1, 8000).catch(async () => {
      await click(named(/^Manage task lists$/))
      await until('the lists or the offer', () => $('input[aria-label="Show My Tasks"]') || named(/Access its tasks/))
      if (named(/Access its tasks/)) await click(named(/Access its tasks/))
      await until('the lists', () => $('input[aria-label="Show My Tasks"]'))
      await sleep(900)
      key('Escape')
      await until('the tasks listed', () => document.querySelectorAll('.tasks-list .task .task-title').length >= 1)
    })
    seen.push(`tasks: ${texts('.tasks-list .task .task-title').join(' | ')}`)
    await spot($('.tasks-view'), 'Tasks that stay with the mail', 'Google Tasks, To Do, CalDAV and Apple’s Reminders in one list, with steps, repeats and files. T makes one from the message you are reading.', 5200)
    await unspot()
    await press('⌘2', () => key('2', { metaKey: true }))
    await sleep(1200)
    await spot($('.tasks-view'), 'Today, Upcoming, Anytime', '⌘1 to ⌘3 group them by when they are due; ⌘4 shows them by list.', 3800)
    await unspot()
    await press('⌘4', () => key('4', { metaKey: true }))
    await sleep(1200)
    seen.push(`task lists: ${texts('.tasks-view h2, .tasks-view h3').join(' | ')}`)
    await spot($('.tasks-view'), 'By list', 'Each list of each account, with what is open and what is done.', 3600)
    await unspot()
    if (named(/^Manage task lists$/)) {
      await click(named(/^Manage task lists$/))
      await sleep(900)
      seen.push(`manage lists: ${$('.calendars')?.textContent.replace(/\s+/g, ' ').slice(0, 300)}`)
      const reminders = inSheet(/Show your Reminders/)
      if (reminders) (await click(reminders), await sleep(1500))
      seen.push(`after Reminders: ${$('.sheet')?.textContent.replace(/\s+/g, ' ').slice(-250)}`)
      await spot($('.sheet'), 'Where tasks come from', 'Each account’s lists, and Apple’s Reminders on a Mac, can be shown or hidden here.', 4400)
      await unspot()
      seen.push(`manage buttons: ${[...document.querySelectorAll('.sheet button')].map((b) => b.textContent.trim()).filter(Boolean).join(' | ')}`)
      await press('Esc', () => key('Escape'))
      await sleep(600)
    }
    await goInbox()
    await open(/Contract draft/)
    await press('T', () => key('t'))
    await until('the task line', () => $('.quick-task input'))
    await typeIn($('.quick-task input'), 'Reply to Tom by Friday', 40)
    await spot($('.quick-task'), 'Linked to the conversation', 'The task opens its message again, and shows on its day in the calendar.', 4200)
    await unspot()
    await press('↵', () => keydown($('.quick-task input'), 'Enter'))
    await sleep(1500)
  })

  await chapter('Feeds', async () => {
    await press('Esc', () => key('Escape'))
    await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
    const feeds = $('nav[aria-label="Feeds"]')
    if (!feeds) throw new Error('no feeds in the sidebar')
    feeds.scrollIntoView({ block: 'center', behavior: 'instant' })
    await sleep(500)
    await spot(feeds, 'Feeds, read like mail', 'Follow RSS, Atom and JSON feeds in folders, read them with the same keys, star what you keep, and import or export OPML.', 4800)
    await unspot()
    const item = feeds.querySelector('.sidebar-list .item')
    if (item) (await click(item), await sleep(1200))
    seen.push(`feed items: ${texts('.list-row .subject').join('; ')}`)
    await goInbox()
  })

  await chapter('AI', async () => {
    await goInbox()
    await open(/Kitchen renovation/)
    await press('⌘J', () => key('j', { metaKey: true }))
    await until('the summary', () => $('.ai-exchange') && !$('.ai-exchange[aria-busy]'))
    seen.push(`summary: ${texts('.ai-answer')[0]}`)
    await spot($('.ai-panel'), 'Ask about a conversation', 'A summary in three lines, then questions about it. You bring your own key (Anthropic, OpenAI, Google or a local model); nothing is sent unless you ask.', 5400)
    await unspot()
    await press('Esc', () => keyHere('Escape'))
    await press('U', () => key('u'))
    await sleep(700)
    await press('⌘J', () => key('j', { metaKey: true }))
    await sleep(400)
    await typeIn($('.ask-mail input'), 'when does my lease end?', 40)
    await press('↵', () => keyHere('Enter'))
    await until('the answer', () => $('.ask-answer') && !$('.ask-answer[aria-busy]'))
    seen.push(`ask: ${$('.ask-answer')?.textContent}`)
    await spot($('.ask-mail'), 'Ask all your mail', 'It searches in your words, in any language, and answers from what it finds, each [1] opening the message it came from. Dictation (⌘D) and Write with AI help you write.', 5600)
  })

  await chapter('Commands', async () => {
    await press('⌘K', () => key('k', { metaKey: true }))
    await sleep(700)
    await spot($('.palette-input') ?? $('.palette'), 'Everything else', '⌘K finds any command, folder, person or setting by its name. Print and Save as PDF, import and export mbox and .eml, and Show original are there too.', 5400)
    await unspot()
    await press('Esc', () => keyHere('Escape'))
    await sleep(500)
    await press('?', () => key('?'))
    await sleep(900)
    await spot($('.sheet') ?? $('body'), 'Every key', 'All shortcuts by place, and yours if you changed them.', 3600)
  })

  await chapter('Settings', async () => {
    await press('⌘,', () => key(',', { metaKey: true }))
    await sleep(900)
    await spot($('.sheet'), 'Yours to set up', 'Light, dark or automatic, three layouts, English or German, notifications, signatures, templates and snippets, and a split inbox.', 5600)
    await unspot()
    await say('Nothing leaves this Mac unless you send it', 3200)
    await say('')
  })

  await say('Dispatch: mail at the speed of your keys', 3600)
  await say('')
  return seen
}

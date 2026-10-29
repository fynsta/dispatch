// Save to contacts: someone you have mail with but never saved goes into a Google account's contacts or Outlook. With a
// Google and a Microsoft account it asks which; Google hasn't allowed it yet, so it asks for the permission, and the
// consent screen allows it. Outlook allowed it before, so it saves at once. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, keyHere, click, consent, savedContacts }) => {
  const seen = []
  const menu = () => [...document.querySelectorAll('.context-menu button')].map((b) => b.textContent)
  const choose = (label) => click([...document.querySelectorAll('.context-menu button')].find((b) => b.textContent.startsWith(label)))
  const choices = () => [...document.querySelectorAll('.palette-item')].map((i) => i.textContent)
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const key = (label, k = label.toLowerCase(), mods = {}) => press(label, () => keydown(document.body, k, mods))
  const open = (subject) => click([...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes(subject)))
  // The backend keeps real time while the page runs faster: wait for what it does by what shows.
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 3)
  await sleep(1200)

  await say('Anna wrote for the first time; she isn’t in your contacts', 1800)
  await open('Logo drafts')
  await until('Anna in the panel', () => $('aside.person h2')?.textContent === 'Anna Schmidt')
  await sleep(1200)
  await say('. shows what can be done with her')
  await key('.')
  await until('the menu', () => menu().length > 0)
  await sleep(900)
  seen.push(`menu for Anna: ${menu().join(' | ')}`)
  await say('Save to contacts')
  await choose('Save Anna Schmidt to contacts')
  await until('the accounts', () => choices().length > 0)
  await sleep(600)
  seen.push(`accounts: ${choices().join(' | ')}`)
  await say('Which account: Google or Outlook', 1200)
  await click([...document.querySelectorAll('.palette-item')].find((i) => i.textContent.includes('mila@gmail.com')))
  await until('the permission sheet', () => $('[role=dialog]'))
  await sleep(600)
  seen.push(`sheet: ${$('[role=dialog]').innerText.replace(/\s+/g, ' ')}`)
  await say('Google hasn’t allowed it yet: signing in again asks for it', 1800)
  await click([...$('[role=dialog]').querySelectorAll('button')].find((b) => b.textContent.startsWith('Sign in to Google again')))
  const asked = await consent()
  seen.push(`consent: ${asked.provider} ${asked.email} asked for ${asked.scopes.join(', ')}`)
  await until('the saved toast', () => toast().startsWith('Saved'))
  seen.push(`toast: ${toast()}`)
  await say('Saved in Google Contacts, so the phone has her too', 2000)
  await key('.')
  await until('the menu', () => menu().length > 0)
  await sleep(900)
  seen.push(`menu after: ${menu().join(' | ')}`)
  await say('Now she’s a contact, it isn’t offered again', 1600)
  await press('esc', () => keyHere('Escape'))

  await say('Jonas, to Outlook, which allowed it before')
  await key('U')
  await sleep(800)
  await open('Q3 numbers')
  await until('Jonas in the panel', () => $('aside.person h2')?.textContent === 'Jonas Weber')
  await sleep(800)
  await key('.')
  await until('the menu', () => menu().length > 0)
  await sleep(600)
  await choose('Save Jonas Weber to contacts')
  await until('the accounts', () => choices().length > 0)
  await sleep(600)
  await click([...document.querySelectorAll('.palette-item')].find((i) => i.textContent.includes('mila@northwind.test')))
  await until('the saved toast', () => toast().startsWith('Saved Jonas'))
  seen.push(`toast: ${toast()}`)
  await say('Saved at once', 1500)

  seen.push(`saved at the providers: ${(await savedContacts()).map((c) => `${c.provider} ${c.account}: ${c.name} <${c.email}>`).join('; ')}`)
  await say('')
  return seen
}

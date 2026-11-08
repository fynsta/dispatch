// A word typed into To without an address stays a chip of its own, marked, when a named address follows it, and sending
// says it isn't an address; "Weber, Jonas <…>" pasted from Outlook is still one person.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, field, top, recipients, paste }) => {
  const seen = []
  const chips = () => [...document.querySelectorAll('.composer .recipient')].map((c) => `${c.querySelector('.recipient-name').textContent}${c.classList.contains('invalid') || c.getAttribute('aria-invalid') === 'true' ? ' (marked)' : ''}`).join(' | ')
  const toast = () => $('.toast')?.textContent?.trim() ?? 'no toast'
  const said = () => [...document.querySelectorAll('.composer .error, .composer [role=alert]')].map((e) => e.textContent.trim()).join(' / ') || 'nothing'

  await say('A name typed without its address…', 1600)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'zorro,')
  await say('…then someone with theirs')
  await typeIn(field('To'), 'Anna Becker <anna@test.local>,', 30)
  await sleep(400)
  seen.push(`chips: ${chips()}; line: ${recipients('To')}`)
  await say('Two chips: the word stays apart, marked', 2200)
  await typeIn(field('Subject'), 'Slides for Thursday')
  await typeIn(top(), 'Hi Anna, the slides are attached.', 30)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(500)
  seen.push(`after ⌘↵: ${said()}; composer ${$('.composer') ? 'open' : 'closed'}`)
  await say('Sending says it isn’t an address', 2400)

  await say('Pasted from Outlook, “Weber, Jonas <…>” is one person')
  const to = field('To')
  to.focus()
  to.setSelectionRange(0, 0)
  await press('⌘V', () => paste(to, { 'text/plain': 'Weber, Jonas <jonas@test.local>, lena@test.local' }))
  await sleep(500)
  seen.push(`after paste: ${chips()}; line: ${recipients('To')}`)
  await say('', 1800)
  return seen
}

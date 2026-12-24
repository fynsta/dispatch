async ({ sleep, until, $, say, press, keydown, deliver }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.list-row.contact')].map((r) => `${r.querySelector('strong').textContent}${r.classList.contains('unread') ? ' •' : ''}`)
  const unanswered = () => $('nav[aria-label="People"] .item:nth-child(2)')?.textContent
  const waits = () => $('aside.person .person-waits')?.textContent ?? 'nobody waits'
  const key = (label) => press(label, () => keydown(document.body, label.toLowerCase()))

  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 1)
  await key('G')
  await key('P')
  await until('Anna and Jonas listed', () => rows().length === 2, 60000)
  await key('J')
  await until('Anna picked', () => $('aside.person h2')?.textContent === 'Anna Schmidt')
  await sleep(1200)
  seen.push(`before: ${rows().join(' | ')} / ${unanswered()} / ${waits()}`)
  await say('People, with nobody waiting for an answer', 2400)

  await say('Anna writes back', 1600)
  await deliver({
    to: 'mila@test.local',
    from: 'Anna Schmidt <anna@northwind.test>',
    subject: 'Re: Slides for the pitch',
    text: 'Hi Mila,\n\nthey look great. Can you send me slide 4 again?\n\nAnna',
  })
  await until('Anna waiting', () => rows()[0] === 'Anna Schmidt •', 60000)
  await until('her panel saying so', () => $('aside.person .person-waits'))
  seen.push(`after: ${rows().join(' | ')} / ${unanswered()} / ${waits()}`)
  await say('She moves to the top with a dot, and Unanswered counts her', 3000)
  return seen
}

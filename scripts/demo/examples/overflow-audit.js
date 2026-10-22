// Every screen in German, as a still each, and what on it overflows: text wider than its box, or wrapped in a control
// of one line's height. In German words run longer than in English, so this is where they don't fit.
//
//   SHOTS=<folder> scripts/demo/run.sh scripts/demo/examples/overflow-audit.js
//
// Uses localization.seed.json's mail.
async ({ sleep, $, keydown, shot, row }) => {
  const seen = []
  const label = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''} “${el.textContent.trim().slice(0, 40)}”`
  function audit(where) {
    const found = new Set()
    for (const el of document.querySelectorAll('body *')) {
      const box = el.getBoundingClientRect()
      if (!box.width || !box.height || el.closest('iframe, svg, .tooltip')) continue
      const style = getComputedStyle(el)
      if (!el.textContent.trim()) continue
      // Text spilling out of its box, where nothing hides it.
      if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && style.overflowX === 'visible' && !['inline'].includes(style.display)) found.add(`spills: ${label(el)} ${el.scrollWidth}>${el.clientWidth}`)
      // A one-line control whose words wrapped.
      if ((el.matches('button, [role=tab], [role=radio], .item, kbd') || style.whiteSpace === 'nowrap') && el.children.length < 4) {
        const text = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim())
        for (const n of text) {
          const r = document.createRange()
          r.selectNodeContents(n)
          if (r.getClientRects().length > 1) found.add(`wraps: ${label(el)}`)
        }
        for (const child of el.querySelectorAll(':scope > span')) if (child.getClientRects().length > 1 || child.getBoundingClientRect().height > parseFloat(getComputedStyle(child).lineHeight || '20') * 1.5) found.add(`wraps: ${label(el)}`)
      }
      // Ellipsed text, cut short.
      if (style.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) found.add(`cut: ${label(el)}`)
    }
    seen.push(`${where}: ${found.size ? [...found].join(' ‖ ') : 'fits'}`)
  }
  const radio = (text) => [...document.querySelectorAll('[role=radio]')].find((r) => r.textContent === text)

  keydown(document.body, ',', { metaKey: true })
  await sleep(700)
  radio('Deutsch').click()
  await sleep(800)
  for (const tab of document.querySelectorAll('.settings-nav [role=tab]')) {
    tab.click()
    await sleep(700)
    const id = tab.id.replace('settings-', '')
    audit(`settings ${id}`)
    await shot(`settings-${id}`)
  }
  $('#settings-accounts').click()
  await sleep(500)
  $('.account-row')?.click()
  await sleep(900)
  audit('account settings')
  await shot('settings-account')
  keydown(document.body, 'Escape')
  await sleep(600)
  keydown(document.body, 'Escape')
  await sleep(600)

  audit('inbox')
  await shot('inbox')
  // A permission's scopes, as Settings → Accounts names them on hover, without a Google account to show them.
  const scopes = document.createElement('span')
  scopes.textContent = 'Read, send and organise mail'
  scopes.title = ['https://mail.google.com/', 'https://www.googleapis.com/auth/contacts.other.readonly', 'https://www.googleapis.com/auth/gmail.settings.basic'].join('\n')
  Object.assign(scopes.style, { position: 'fixed', right: '40px', top: '300px', zIndex: 40, background: 'var(--bg)', padding: '4px' })
  document.body.append(scopes)
  scopes.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))
  await sleep(700)
  const tip = $('.tooltip')
  seen.push(`tooltip: ${tip ? `${Math.round(tip.getBoundingClientRect().width)}px wide, ${tip.scrollWidth > tip.clientWidth ? 'spills' : 'fits'}, ${tip.getBoundingClientRect().right <= innerWidth ? 'inside' : 'outside'} the window` : 'none'}`)
  await shot('tooltip')
  scopes.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse' }))
  scopes.remove()
  row(/Q3-Zahlen/).click()
  await sleep(1500)
  audit('reader')
  await shot('reader')
  keydown(document.body, 'r')
  await sleep(1200)
  audit('composer')
  await shot('composer')
  keydown(document.activeElement ?? document.body, 'Escape')
  await sleep(600)
  keydown(document.body, 'Escape')
  await sleep(600)
  keydown(document.body, 'k', { metaKey: true })
  await sleep(800)
  audit('palette')
  await shot('palette')
  keydown(document.body, 'Escape')
  await sleep(500)
  keydown(document.body, '?', { shiftKey: true })
  await sleep(800)
  audit('shortcuts')
  await shot('shortcuts')
  keydown(document.body, 'Escape')
  await sleep(500)
  keydown(document.body, 'g')
  keydown(document.body, 'c')
  await sleep(1200)
  audit('calendar')
  await shot('calendar')
  // An event open, with what can be done with it.
  ;[...document.querySelectorAll('.event')].find((e) => e.textContent.includes('Quartalsplanung'))?.click()
  await sleep(900)
  audit('event')
  await shot('event')
  keydown(document.body, 'Escape')
  await sleep(500)
  // A new event: the line to type it in, then the editor with every field.
  keydown(document.body, 'c')
  await sleep(900)
  audit('new event')
  await shot('new-event')
  keydown(document.activeElement ?? document.body, 'Escape')
  await sleep(600)
  keydown(document.body, 'k', { metaKey: true })
  await sleep(600)
  ;[...document.querySelectorAll('.palette-item')].find((i) => i.textContent.startsWith('Neues Ereignis im Editor'))?.click()
  await sleep(1000)
  audit('event editor')
  await shot('event-editor')
  return seen
}

// Templates, whole messages with their files, saved from the composer and used with ; or ⌘K; and drafts in windows of
// their own, side by side, each sending through the main window with its Undo.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, button, field, top, body, pickFiles, nextWindow, showWindow, showing, inWindow }) => {
  const seen = []
  const files = (doc = document) => [...doc.querySelectorAll('.composer .file-card-name')].map((f) => f.textContent.trim())
  const toast = () => $('.toast')?.textContent ?? ''
  /** Waits for what the backend does, such as saving a draft, by what shows once it is done. */
  async function until(done, timeout = 15000) {
    for (let waited = 0; !done(); waited += 100) {
      if (waited > timeout) throw new Error(`Waited in vain for ${done}, after ${JSON.stringify(seen)}; the composer says ${$('.composer .error, .composer .ask')?.textContent}, its text ${body()?.value}`)
      await sleep(100)
    }
  }

  // Saving a template.
  await say('Templates: a whole message to start from, files and all', 2200)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('Subject'), 'Partner packages for the Spring Cohort')
  await typeIn(top(), "Hi {first_name},\n\nthanks for your interest! Our partner packages are attached. Happy to talk them through.", 26)
  pickFiles('Partner packages 2027.pdf')
  await click($('.composer button[aria-label="Attach"]'))
  await sleep(600)
  await say('Template saves it, without your signature')
  await click(button(/^\s*Template/))
  await typeIn(document.activeElement, 'packages', 70)
  await press('↵', () => document.activeElement.form.requestSubmit())
  await sleep(700)
  seen.push(`saved: ${$('.composer-foot .muted')?.textContent}`)
  await say('', 600)
  await press('Esc', () => keyHere('Escape'))
  await until(() => !$('.composer'))
  await sleep(800)

  // Using it with ;.
  await say('Type ; and its name in any message')
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'lena@test.local')
  await press('↵', () => keydown(field('To'), 'Enter'))
  await typeIn(top(), ';pack', 90)
  await sleep(500)
  seen.push(`offered: ${[...document.querySelectorAll('.snippet-choice')].map((o) => o.textContent.trim()).join(' | ')}`)
  await say('Templates show beside the snippets', 1800)
  await press('↵', () => keyHere('Enter'))
  await sleep(900)
  seen.push(`filled in: subject “${field('Subject').value}”, text “${body().value.split('\n')[0]}”, files ${files()}`)
  await say('Subject, text and files go in, with Lena’s name', 2600)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await until(() => !$('.composer'))
  seen.push(`after ⌘↵: ${toast()}`)
  await say('')
  await sleep(6500)
  seen.push(`after sending: ${toast()}`)

  // Windows of their own.
  await say('A draft can have a window of its own', 1600)
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await typeIn($('.palette input'), 'packages', 60)
  await sleep(600)
  seen.push(`palette: ${[...document.querySelectorAll('.palette-item')].map((i) => i.textContent.trim()).join(' | ')}`)
  await press('↵', () => keyHere('Enter'))
  await sleep(700)
  await typeIn(field('To'), 'jonas@test.local')
  await press('↵', () => keydown(field('To'), 'Enter'))
  await say('⌘⇧O takes it out of the main window')
  await press('⌘⇧O', () => keyHere('O', { metaKey: true, shiftKey: true }))
  const first = await nextWindow()
  const one = await showWindow(first, { left: innerWidth * 0.06, top: innerHeight * 0.1, width: innerWidth * 0.42, height: innerHeight * 0.74 })
  const a = inWindow(one)
  seen.push(`window 1: ${one.document.title}, to ${a.recipients('To')}, files ${files(one.document)}, main composer ${$('.composer') ? 'open' : 'closed'}`)
  await say('…and the main window is free again', 1800)
  await say('⇧C writes a new message in another window, side by side')
  await press('⇧C', () => keydown(document.body, 'C', { shiftKey: true }))
  const second = await nextWindow()
  const two = await showWindow(second, { left: innerWidth * 0.52, top: innerHeight * 0.1, width: innerWidth * 0.42, height: innerHeight * 0.74 })
  const b = inWindow(two)
  await typeIn(b.field('To'), 'lena@test.local')
  await press('↵', () => keydown(b.field('To'), 'Enter'))
  await typeIn(b.field('Subject'), 'Kick-Off on Monday')
  await typeIn(b.top(), 'Hi Lena,\n\nsee you at the Kick-Off on Monday!', 30)
  seen.push(`window 2: ${two.document.title}`)
  await say('Write in either, then send from the one that’s ready')
  a.body().focus()
  await press('⌘↵', () => a.keyHere('Enter', { metaKey: true }))
  await until(() => !showing(first))
  seen.push(`window 1 after ⌘↵: ${showing(first) ? 'open' : 'closed'}; main window says “${toast()}”`)
  await say('It goes from the main window, with Undo', 2600)
  await say('Esc closes the other, kept in Drafts')
  // Back in that window, as a click in it would be.
  b.body().focus()
  await press('Esc', () => b.keyHere('Escape'))
  await until(() => !showing(second))
  seen.push(`window 2 after Esc: ${showing(second) ? 'open' : 'closed'}`)
  await sleep(4000)
  seen.push(`at the end: ${toast()}`)
  await say('')
  return seen
}

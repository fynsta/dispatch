// A message saves as .eml while its server can't be reached, from the copy on this Mac; the file saved is read back here.
async ({ sleep, $, say, press, keydown, typeIn, click, network }) => {
  const seen = []
  const toast = () => $('[role=status]')?.textContent.trim() ?? ''
  const rows = () => [...document.querySelectorAll('.list-row')]
  const until = async (check, what, timeout = 40000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > timeout) throw new Error(`Never saw ${what}`)
      await sleep(200)
    }
  }
  // The file saved, as it is made: the window's policy lets nothing fetch a blob: address back.
  const saved = []
  const blobs = new Map()
  const objectUrl = URL.createObjectURL
  URL.createObjectURL = (blob) => {
    const url = objectUrl(blob)
    blobs.set(url, blob)
    return url
  }
  const clickLink = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () {
    saved.push({ blob: blobs.get(this.href), name: this.download })
    return clickLink.call(this)
  }
  const palette = async (words) => {
    await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
    await typeIn($('.palette input'), words, 45)
    await sleep(500)
    await press('↵', () => keydown($('.palette input'), 'Enter'))
  }
  try {
    await until(() => rows().length, 'the list')
    await sleep(1200)
    const first = rows()[0]
    seen.push(`opening: ${first.querySelector('.subject')?.textContent}`)
    await click(first)
    await until(() => $('.conversation .reader-message'), 'the message open')
    // The copy keeps the message's HTML in its sync round.
    await sleep(9000)
    await say('Now the connection is gone', 1800)
    await network(false)
    await sleep(1000)
    await palette('save as .eml')
    await until(() => saved.length || /reached|wrong|gone/i.test(toast()), 'the .eml saved, or why not', 20000)
    await sleep(800)
    if (!saved.length) seen.push(`not saved: ${toast()}`)
    else {
      const text = await saved[0].blob.text()
      seen.push(`saved “${saved[0].name}”: ${/^Subject: .*$/m.exec(text)?.[0]}, ${/^From: .*$/m.exec(text)?.[0]}, ${text.length} bytes`)
      await say(`Saved “${saved[0].name}”, offline`, 2400)
    }
    seen.push(`notice: ${toast() || 'none'}`)
    await network(true)
    return seen
  } catch (e) {
    return [...seen, `failed: ${e.message}`, `notice: ${toast()}`]
  } finally {
    HTMLAnchorElement.prototype.click = clickLink
    URL.createObjectURL = objectUrl
  }
}

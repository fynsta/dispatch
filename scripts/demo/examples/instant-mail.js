// Moving between conversations shows each mail at once, at its height.
async ({ sleep, $, say, click, row }) => {
  const seen = []
  // Each frame as it is first painted: what text it holds and how tall it is then.
  const first = new Map()
  ;(function watch() {
    for (const frame of document.querySelectorAll('iframe.mail')) {
      if (first.has(frame)) continue
      const doc = frame.contentDocument
      first.set(frame, `${(doc?.body?.innerText ?? '').trim().length} characters, ${frame.offsetHeight} px`)
    }
    requestAnimationFrame(watch)
  })()
  const open = async (subject) => {
    await click(row(subject))
    await sleep(900)
    const frame = $('iframe.mail')
    const doc = frame.contentDocument
    seen.push(`${subject}: first painted with ${first.get(frame)}; settled at ${frame.offsetHeight} px`)
    return doc
  }

  await sleep(1200)
  await say('Moving between conversations')
  const listing = await open(/new listing/)
  await open(/Sofa/)
  await open(/offsite/)
  await open(/new listing/)
  await open(/Sofa/)
  await say('Each mail shows at once, at its full height', 2200)

  const doc = $('iframe.mail').contentDocument
  const blocked = await new Promise((resolve) => {
    doc.addEventListener('securitypolicyviolation', () => resolve('blocked'), { once: true })
    const img = doc.createElement('img')
    img.src = 'https://flats.test/sneaky.png'
    doc.body.append(img)
    setTimeout(() => resolve('not blocked'), 1000)
  })
  seen.push(`a remote image added to the mail: ${blocked}`)
  seen.push(`the listing's script: ${listing.title === 'ran' ? 'ran' : 'did not run'}`)
  return seen
}

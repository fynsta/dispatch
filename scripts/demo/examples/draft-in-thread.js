// Opening a message that has been answered keeps it in focus; a draft in the conversation looks unsent, offers Edit and
// Send, and says nothing about images.
async ({ sleep, say, click, button, row, $ }) => {
  const seen = []
  const focused = () => $('.reader-message[data-focused]')?.querySelector('strong')?.textContent + ' / ' + ($('.reader-message[data-focused]')?.querySelector('.message-subject, .plain')?.textContent ?? '').slice(0, 30)
  await say('Opening a message that has an answer and a draft after it', 1800)
  await click(row(/Lunch on Thursday/))
  await sleep(1800)
  const messages = [...document.querySelectorAll('.conversation .reader-message')]
  seen.push(`messages: ${messages.length}`)
  seen.push(`focused: ${focused()}`)
  seen.push(`draft boxed: ${!!$('.reader-message.is-draft')}`)
  seen.push(`draft buttons: ${[...document.querySelectorAll('.draft-actions button')].map((b) => b.textContent.trim())}`)
  seen.push(`images notice: ${!!$('.images-off')}`)
  await say('The first message stays in focus; the draft is boxed, with Edit draft and Send', 3000)
  const edit = button(/Edit draft/)
  await click(edit)
  await sleep(1200)
  seen.push(`composer open: ${!!$('.composer')}`)
  await say('Edit draft opens it in the composer', 2000)
  return seen
}

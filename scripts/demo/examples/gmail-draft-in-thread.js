// On Gmail a draft in a conversation is found in All Mail, where Gmail marks it by its label rather than the \Draft flag:
// it shows as a draft all the same, boxed, with Edit draft and Send.
async ({ sleep, say, click, row, $ }) => {
  const seen = []
  await say('A Gmail conversation with a reply still in Drafts', 1800)
  await click(row(/SMTP ports/))
  await sleep(1800)
  seen.push(`messages: ${document.querySelectorAll('.conversation .reader-message').length}`)
  seen.push(`draft boxed: ${!!$('.reader-message.is-draft')}`)
  seen.push(`draft tag: ${$('.reader-message.is-draft .draft-tag')?.textContent ?? null}`)
  seen.push(`draft buttons: ${[...document.querySelectorAll('.draft-actions button')].map((b) => b.textContent.trim())}`)
  await say('The reply is shown as a draft, with Edit draft and Send', 3000)
  return seen
}

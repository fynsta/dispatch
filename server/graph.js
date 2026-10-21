// Microsoft accounts send through Microsoft Graph, which unlike SMTP works without SMTP AUTH turned on for the mailbox.
export const GRAPH_SEND_SCOPE = 'https://graph.microsoft.com/Mail.Send'

/** Sends `raw` MIME from the signed-in mailbox; Graph takes the recipients, Bcc included, from its headers and files a copy in Sent Items. */
export async function sendMime(token, raw) {
  const response = await fetch('https://graph.microsoft.com/v1.0/me/sendMail', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' },
    body: raw.toString('base64'),
  })
  if (response.ok) return
  const { error } = await response.json().catch(() => ({}))
  throw new Error(error?.message ?? `Microsoft refused the message (${response.status}).`)
}

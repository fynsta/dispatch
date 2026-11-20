// What a demo left behind, printed by run.sh once it has filmed: the mail that reached Mailpit, or with PROVIDERS=1 the
// contacts saved and files put at Google and Microsoft; what a seed's Dispatch server holds; the web's images mail
// loaded (feeds.mjs); and the files Save all saved.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const { DEMO_PROVIDERS, DEMO_MAILPIT, DEMO_SERVER, DEMO_SERVER_TOKEN, DEMO_FEEDS, DEMO_SAVES } = process.env
const get = (url, headers) => fetch(url, { headers }).then((r) => r.json())
function list(title, lines) {
  console.log(`${title}:`)
  for (const line of lines.length ? lines : ['none']) console.log(`  ${line}`)
}

if (DEMO_PROVIDERS) {
  const providers = `http://127.0.0.1:${DEMO_PROVIDERS}`
  list('Contacts saved at Google and Microsoft', (await get(`${providers}/created`)).map((c) => `${c.provider} ${c.account}: ${c.name} <${c.email}>${c.organization ? `, ${c.organization}` : ''}`))
  const uploaded = await get(`${providers}/uploaded`)
  if (uploaded.length) list('Files put in Drive and OneDrive', uploaded.map((f) => `${f.email}: ${f.name}, ${f.bytes} bytes, ${f.link}`))
} else {
  const { messages } = await get(`${DEMO_MAILPIT}/api/v1/messages`)
  list('Mail that reached Mailpit', messages.reverse().map((m) => `to ${[...(m.To ?? []), ...(m.Cc ?? [])].map((t) => t.Address).join(', ')}:"${m.Subject}", ${m.Attachments} attachment(s): ${m.Snippet.slice(0, 70)}`))
}
if (DEMO_SERVER) {
  const token = { 'x-dispatch-token': DEMO_SERVER_TOKEN }
  const accounts = await get(`${DEMO_SERVER}/api/accounts`, token)
  const jobs = await get(`${DEMO_SERVER}/api/link/jobs`, token)
  list('What the Dispatch server holds', [`accounts: ${accounts.map((a) => a.email).join(', ') || 'none'}`, `jobs: ${jobs.map((j) => `${j.kind} at ${j.at}`).join(', ') || 'none'}`])
}
const fromWeb = await get(`${DEMO_FEEDS}/web/requested`).catch(() => [])
if (fromWeb.length) list('Images mail loaded from the web (feeds.mjs)', fromWeb)
const downloads = join(DEMO_SAVES, 'Downloads')
if (existsSync(downloads)) list('Files saved in Downloads', readdirSync(downloads))

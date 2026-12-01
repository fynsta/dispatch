import { once } from 'node:events'
import { basename } from 'node:path'
import { getAccount, listAccounts } from '../accounts/accounts.ts'
import * as log from '../log.ts'
import { backup } from '../mail/backup.ts'
import { lookOf } from '../mail/filekinds.ts'
import { emlName, mboxEntry, messagesIn } from '../mail/mailfiles.ts'
import { expiring } from '../expiring.ts'
import { messageFileName } from '../text/filenames.ts'
import { accountName } from '../accounts/names.ts'
import { saveFiles } from '../freshFile.ts'
import { listedFiles, readMessage } from '../mail/reading.ts'
import { language, t } from '../text/words.ts'
import { dayKey } from '../text/dates.ts'
import { refusal } from '../refusal.ts'
import { attachmentAt, inert, misfit, needsApp, streamed, type Context } from './shared.ts'
import type { App, MessageAt } from '../api/files.js'
import * as mailMessages from '../mail/messages.ts'
import { importInto } from '../mail/importing.ts'
import * as mailFolders from '../mail/folders.ts'

type Chosen = { accountId: string; folder: string; uid: number }[]

// The Finder fetches mail dragged out of the window without a token, so it is served by its random ID alone, once (macOS records where a download came from).
const handed = expiring<string, Chosen>(60 * 60_000)

export const isHanded = (id: string) => handed.get(id) !== undefined

function taken(id: string) {
  const items = handed.get(id)
  if (!items) throw refusal(404, t('Those messages are no longer available. Save them again.'))
  handed.delete(id)
  return items
}

const page = (body: { html?: unknown; allowed?: unknown }): [html: string, allowed: string[]] => [String(body.html ?? ''), (Array.isArray(body.allowed) ? body.allowed : []).map(String)]

export function filesRoutes(app: App, { broadcast, desktop }: Context) {
  app.get('/api/attachments', async (req, res) => {
    const { account, folder, uid } = req.query
    const files = await listedFiles(getAccount(account), await readMessage(getAccount(account), folder, uid))
    res.json(files.map((file) => ({ filename: file.filename, contentType: file.contentType, size: file.size, content: file.content.toString('base64') })))
  })

  app.get('/api/source', async (req, res) => {
    const { account, folder, uid } = req.query
    res.json({ source: await mailMessages.source(getAccount(account), folder, uid) })
  })

  app.get('/api/eml', async (req, res) => {
    const chosen = req.query.selection && taken(req.query.selection)[0]
    const { account, folder, uid } = chosen ? { account: chosen.accountId, folder: chosen.folder, uid: chosen.uid } : (req.query as MessageAt)
    const source = await mailMessages.original(getAccount(account), folder, Number(uid))
    if (!source) throw refusal(404, t('This message is gone; it may have been moved.'))
    inert(res).attachment(await emlName(source)).type('message/rfc822').send(source)
  })

  app.post('/api/mbox', (req, res) => {
    handed.set(String(req.body.selection), req.body.items)
    res.json({})
  })

  app.get('/api/mbox', async (req, res) => {
    const items: { accountId?: string; folder?: string; uid?: number }[] = req.query.selection ? taken(req.query.selection) : [{ accountId: req.query.account, folder: req.query.folder }]
    const groups = Map.groupBy(items, (item) => JSON.stringify([item.accountId, item.folder]))
    inert(res).attachment(messageFileName(req.query.name, 'mbox', t)).type('application/mbox')
    try {
      for (const [key, group] of groups) {
        const [accountId, folder] = JSON.parse(key)
        const uids = group.some((item) => item.uid === undefined) ? undefined : group.map((item) => Number(item.uid))
        for await (const message of mailMessages.sources(getAccount(accountId), folder, uids)) {
          if (!message.source) continue
          if (!res.write(mboxEntry(message.source, message.internalDate, message.flags))) await once((res as any), 'drain')
          if (res.destroyed) return
        }
      }
      res.end()
    } catch (error) {
      log.warn('export: could not write mbox', { error })
      // Once the file has begun, the download can only be cut short, which signals it did not finish.
      if (res.headersSent) res.destroy(error)
      else throw error
    }
  })

  app.post('/api/import', async (req, res) => {
    const { account: accountId, folder, name } = req.query
    const account = getAccount(accountId)
    try {
      const counts = await importInto(account, folder, messagesIn(req as unknown as AsyncIterable<Uint8Array>), {
        name,
        onProgress: (imported) => imported % 250 === 0 && broadcast({ type: 'notice', text: t('Importing… {n} messages so far', { n: imported.toLocaleString(language()) }) }),
      })
      res.json(counts)
    } finally {
      broadcast({ type: 'mail', accountId })
    }
  })

  app.post('/api/export', async (req, res) => {
    const desk = needsApp(desktop, 'chooseFolder', t('Exporting is only in the app.'))
    const { format } = req.body
    const include = { mail: req.body.mail === true, contacts: req.body.contacts === true, calendars: req.body.calendars === true }
    if ((format !== 'eml' && format !== 'mbox') || !Object.values(include).some(Boolean)) throw misfit()
    const accounts = req.body.accounts ? req.body.accounts.map((id) => getAccount(id)) : listAccounts().filter((account) => !account.via)
    await streamed(res, 'export: could not write', async (say, signal) => {
      const into = await desk.chooseFolder(t('Export Mail'))
      if (signal.aborted) return
      if (!into) return say({ declined: true })
      const done = await backup({
        into,
        day: dayKey(new Date()),
        accounts,
        format,
        include,
        reading: { folders: mailFolders.listFolders, sources: (account, path, options) => mailMessages.sources(account, path, undefined, options) },
        signal,
        onFolder: (account, path) => say({ folder: path, account: accountName(account) }),
        onMessages: (messages) => messages % 25 === 0 && say({ messages }),
      })
      say({ done: { ...done, folder: basename(done.folder) } })
    })
  })

  app.get('/api/attachment', async (req, res) => {
    const { attachment, name } = await attachmentAt(req.query)
    inert(res).attachment(name).type(attachment.contentType)
    // The window shows a PDF in a frame, which a download would leave empty.
    if (req.query.view && lookOf({ filename: name, contentType: attachment.contentType }) === 'pdf') res.type('application/pdf').set('content-disposition', res.get('content-disposition')!.replace(/^attachment/, 'inline'))
    res.send(attachment.content)
  })

  app.post('/api/attachments/save', async (req, res) => {
    const desk = needsApp(desktop, 'chooseFolder', t('Saving all attachments at once is only in the app.'))
    const { account, folder, uid } = req.body
    const attachments = await listedFiles(getAccount(account), await readMessage(getAccount(account), folder, uid))
    if (!attachments.length) throw refusal(404, t('This message has no attachments.'))
    const into = await desk.chooseFolder(t('Save All Attachments'))
    if (!into) return res.json({ files: [] })
    res.json({ folder: basename(into), files: await saveFiles(into, attachments) })
  })
  app.post('/api/print', async (req, res) => {
    await needsApp(desktop, 'print', t('Printing is only in the app.')).print(...page(req.body), String(req.body.title ?? 'Message'))
    res.json({})
  })
  app.post('/api/pdf', async (req, res) => {
    const pdf = await needsApp(desktop, 'pdf', t('Saving as PDF is only in the app.')).pdf(...page(req.body))
    res.type('application/pdf').send(pdf)
  })
}

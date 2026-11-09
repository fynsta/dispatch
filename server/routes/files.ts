import { simpleParser } from 'mailparser'
import { once } from 'node:events'
import { basename } from 'node:path'
import { getAccount, listAccounts } from '../accounts/accounts.ts'
import * as log from '../log.ts'
import * as scheduler from '../scheduler.ts'
import { backup } from '../mail/backup.ts'
import { lookOf } from '../mail/filekinds.ts'
import { fileName, mboxEntry, messagesIn } from '../mail/mailfiles.ts'
import { saveFiles } from '../mail/save-files.ts'
import { listedFiles, readMessage } from '../mail/reading.ts'
import { language, t } from '../text/words.ts'
import { attachmentAt, inert, linesOf, misfit, needsApp, type Context } from './shared.ts'
import type { App, MessageAt } from '../api/files.js'
import * as mailMessages from '../mail/messages.ts'
import * as changes from '../mail/changes.ts'
import * as mailFolders from '../mail/folders.ts'

/** The page to print or save as PDF, as the window's print.ts made it, with the addresses it may load from the web. */
const page = (body: { html?: unknown; allowed?: unknown }): [html: string, allowed: string[]] => [String(body.html ?? ''), (Array.isArray(body.allowed) ? body.allowed : []).map(String)]

const handed = new Map<string, { accountId: string; folder: string; uid: number }[]>()

/**
 * Whether messages wait under `id` to be fetched as a file. Mail dragged out of the window to the Finder is fetched by
 * the browser without a token, so what the window handed over (POST /api/mbox) is served by its random ID alone, once,
 * because macOS records where a download came from.
 */
export const isHanded = (id: string) => handed.has(id)

/** Routes for mail as files: a message's source, .eml, mbox, importing, attachments, printing and PDFs. */
export function filesRoutes(app: App, { broadcast, desktop }: Context) {
  // The files a message lists, with their content, for a forward to carry.
  app.get('/api/attachments', async (req, res) => {
    const { account, folder, uid } = req.query
    const files = await listedFiles(getAccount(account), await readMessage(getAccount(account), folder, uid))
    res.json(files.map((file) => ({ filename: file.filename, contentType: file.contentType, size: file.size, content: file.content.toString('base64') })))
  })

  // The raw message, for "Show original".
  app.get('/api/source', async (req, res) => {
    const { account, folder, uid } = req.query
    res.json({ source: await mailMessages.source(getAccount(account), folder, uid) })
  })

  // A message as an .eml file named after its subject, to keep or open in another app.
  app.get('/api/eml', async (req, res) => {
    const chosen = req.query.selection && taken(req.query.selection)?.[0]
    if (req.query.selection && !chosen) return res.status(404).json({ error: t('Those messages are no longer to be had. Save them again.') })
    const { account, folder, uid } = chosen ? { account: chosen.accountId, folder: chosen.folder, uid: chosen.uid } : (req.query as MessageAt)
    const source = await mailMessages.original(getAccount(account), folder, Number(uid))
    if (!source) return res.status(404).json({ error: t('This message is gone; it may have been moved.') })
    // Parse only the headers for the subject; it may be encoded or in another charset.
    const end = source.indexOf('\r\n\r\n')
    const headers = end === -1 ? source : source.subarray(0, end + 4)
    inert(res).attachment(fileName((await simpleParser(headers)).subject, 'eml')).type('message/rfc822').send(source)
  })

  // Registers messages chosen to save as a file ([{ accountId, folder, uid }]) under an ID from the window, since there may
  // be more than a URL can carry. Kept for an hour so the download, or the Finder, can fetch them once by `selection`.
  app.post('/api/mbox', (req, res) => {
    const id = String(req.body.selection)
    handed.set(id, req.body.items)
    scheduler.after(60 * 60_000, () => handed.delete(id))
    res.json({})
  })
  const taken = (id: string) => {
    const items = handed.get(id)
    handed.delete(id)
    return items
  }

  // Mail as an mbox file for other mail apps to import: a whole folder, or the messages of a `selection`, named `name`.
  // It is streamed as it is read, so a large folder is never held in memory at once.
  app.get('/api/mbox', async (req, res) => {
    const items: { accountId?: string; folder?: string; uid?: number }[] | undefined = req.query.selection ? taken(req.query.selection) : [{ accountId: req.query.account, folder: req.query.folder }]
    if (!items) return res.status(404).json({ error: t('Those messages are no longer to be had. Save them again.') })
    const groups = Map.groupBy(items, (item) => JSON.stringify([item.accountId, item.folder]))
    inert(res).attachment(fileName(req.query.name, 'mbox')).type('application/mbox')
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
      // Once the file has begun, the download can only be cut short, which signals it didn't finish.
      if (res.headersSent) res.destroy(error)
      else throw error
    }
  })

  // Imports mail from another app into `folder`: an .eml, .emlx or mbox file, or Outlook's .pst or .olm named `name`, with
  // the file content as the request body (importInto). Long imports report progress every 250 messages.
  app.post('/api/import', async (req, res) => {
    const { account: accountId, folder, name } = req.query
    const account = getAccount(accountId)
    try {
      const counts = await changes.importInto(account, folder, messagesIn(req as unknown as AsyncIterable<Uint8Array>), {
        name,
        onProgress: (imported) => imported % 250 === 0 && broadcast({ type: 'notice', text: t('Importing… {n} messages so far', { n: imported.toLocaleString(language()) }) }),
      })
      res.json(counts)
    } catch (error) {
      // A file that isn't mail is a user error, not a failure.
      const refused = (error as Error & { status?: number })
      if (refused.status !== 400) throw error
      res.status(400).json({ error: refused.message })
    } finally {
      broadcast({ type: 'mail', accountId })
    }
  })

  // A backup of the requested accounts' (default: all) mail, contacts and calendars, as selected, into a new folder inside
  // the one the user picks. Mailboxes are streamed as read, so any size fits; the response streams progress.
  app.post('/api/export', async (req, res) => {
    const desk = needsApp(desktop, 'chooseFolder', t('Exporting is only in the app.'))
    const { format } = req.body
    const include = { mail: req.body.mail === true, contacts: req.body.contacts === true, calendars: req.body.calendars === true }
    if ((format !== 'eml' && format !== 'mbox') || !Object.values(include).some(Boolean)) throw misfit()
    const accounts = req.body.accounts ? req.body.accounts.map((id) => getAccount(id)) : listAccounts().filter((account) => !account.via)
    res.type('application/x-ndjson')
    const say = linesOf(res)
    // If the request is dropped while the folder is being asked for, don't start once one is picked.
    const stop = new AbortController()
    res.on('close', () => stop.abort())
    const into = await desk.chooseFolder(t('Export Mail'))
    if (stop.signal.aborted) return
    if (!into) return (say({ declined: true }), res.end())
    try {
      const done = await backup({
        into,
        day: new Date().toISOString().slice(0, 10),
        accounts,
        format,
        include,
        reading: { folders: mailFolders.folders, sources: (account, path, options) => mailMessages.sources(account, path, undefined, options) },
        signal: stop.signal,
        onFolder: (account, path) => say({ folder: path, account: account.label || account.email }),
        onMessages: (messages) => messages % 25 === 0 && say({ messages }),
      })
      say({ done: { ...done, folder: basename(done.folder) } })
    } catch (error) {
      if (!stop.signal.aborted) (log.warn('export: could not write', { error }), say({ error: (error as Error).message }))
    }
    res.end()
  })

  app.get('/api/attachment', async (req, res) => {
    const { attachment, name } = await attachmentAt(req.query)
    inert(res).attachment(name).type(attachment.contentType)
    // The window shows a PDF in a frame, which a download would leave empty.
    if (req.query.view && lookOf({ filename: name, contentType: attachment.contentType }) === 'pdf') res.type('application/pdf').set('content-disposition', res.get('content-disposition')!.replace(/^attachment/, 'inline'))
    res.send(attachment.content)
  })

  // Save all: writes every attachment of a message into the folder the app asks the user for, numbering clashing names
  // instead of overwriting. If cancelled, nothing is saved and `files` is empty.
  app.post('/api/attachments/save', async (req, res) => {
    const desk = needsApp(desktop, 'chooseFolder', t('Saving all attachments at once is only in the app.'))
    const { account, folder, uid } = req.body
    // The files the reader lists, not inline HTML images or an invitation's or report's own parts.
    const attachments = await listedFiles(getAccount(account), await readMessage(getAccount(account), folder, uid))
    if (!attachments.length) return res.status(404).json({ error: t('This message has no attachments.') })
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

import { simpleParser } from 'mailparser'
import { once } from 'node:events'
import { basename } from 'node:path'
import { getAccount, listAccounts } from '../accounts/accounts.ts'
import * as log from '../log.ts'
import { backup } from '../mail/backup.ts'
import * as mail from '../mail/mail.ts'
import * as cache from '../mail/cache.ts'
import { fileName, mboxEntry, messagesIn } from '../mail/mailfiles.ts'
import * as reach from '../reach.ts'
import { saveFiles } from '../mail/save-files.ts'
import { attachmentName, listedFiles } from '../mail/sources.ts'
import { language, t } from '../words.ts'
import { inert, linesOf, misfit } from './shared.ts'

type MessageAt = import('../api/files.js').MessageAt

/**
 * Mail as files: a message’s source, .eml, mbox, importing, attachments, printing and PDFs.
 */
export function filesRoutes(app: import('../api/files.js').App, { broadcast, desktop, handed, page }: import('./shared.ts').Context) {
  // The files a message lists, with their content, for a forward of it to carry.
  app.get('/api/attachments', async (req, res) => {
    const { account, folder, uid } = req.query
    const parsed = await mail.message(getAccount(account), folder, uid)
    const files = await listedFiles(getAccount(account), parsed)
    res.json(files.map((a) => ({ filename: a.filename, contentType: a.contentType, size: a.size, content: a.content.toString('base64') })))
  })

  // The raw message, for "Show original".
  app.get('/api/source', async (req, res) => {
    const { account, folder, uid } = req.query
    res.json({ source: await mail.source(getAccount(account), folder, uid) })
  })

  // A message to keep or take to another app, as an .eml file named after its subject.
  app.get('/api/eml', async (req, res) => {
    const chosen = req.query.selection && taken(req.query.selection)?.[0]
    if (req.query.selection && !chosen) return res.status(404).json({ error: t('Those messages are no longer to be had. Save them again.') })
    const { account, folder, uid } = chosen ? { account: chosen.accountId, folder: chosen.folder, uid: chosen.uid } : (req.query as MessageAt)
    // While the server can't be reached, as the copy on this Mac keeps recent mail as it came.
    const copy = () => cache.keptSource(account, folder, Number(uid))
    let source: Buffer | null = reach.isDown(account) ? copy() : null
    try {
      source ||= await mail.original(getAccount(account), folder, Number(uid))
    } catch (error) {
      if (!reach.unreachable(error) || !(source = copy())) throw error
    }
    if (!source) return res.status(404).json({ error: t('This message is gone; it may have been moved.') })
    // The subject from the headers alone, which may be in another charset or encoded.
    const end = source.indexOf('\r\n\r\n')
    const headers = end === -1 ? source : source.subarray(0, end + 4)
    inert(res).attachment(fileName((await simpleParser(headers)).subject, 'eml')).type('message/rfc822').send(source)
  })

  // Messages chosen to save as a file, [{ accountId, folder, uid }], by the ID the window gave them: there may be more than
  // an address can carry. Kept an hour, for the download, or the Finder, to fetch once by `selection`.
  app.post('/api/mbox', (req, res) => {
    const id = String(req.body.selection)
    handed.set(id, req.body.items)
    setTimeout(() => handed.delete(id), 60 * 60_000).unref()
    res.json({})
  })
  const taken = (id: string) => {
    const items = handed.get(id)
    handed.delete(id)
    return items
  }

  // Mail as an mbox file, which other mail apps import: a whole folder, or the messages of a `selection`, named `name`.
  // It is written as it is read, so that a large folder is never held at once.
  app.get('/api/mbox', async (req, res) => {
    const items: { accountId?: string; folder?: string; uid?: number }[] | undefined = req.query.selection ? taken(req.query.selection) : [{ accountId: req.query.account, folder: req.query.folder }]
    if (!items) return res.status(404).json({ error: t('Those messages are no longer to be had. Save them again.') })
    const groups = Map.groupBy(items, (i) => JSON.stringify([i.accountId, i.folder]))
    inert(res).attachment(fileName(req.query.name, 'mbox')).type('application/mbox')
    try {
      for (const [key, group] of groups) {
        const [accountId, folder] = JSON.parse(key)
        const uids = group.some((i) => i.uid === undefined) ? undefined : group.map((i) => Number(i.uid))
        for await (const m of mail.sources(getAccount(accountId), folder, uids)) {
          if (!m.source) continue
          if (!res.write(mboxEntry(m.source, m.internalDate, m.flags))) await once((res as any), 'drain')
          if (res.destroyed) return
        }
      }
      res.end()
    } catch (error) {
      log.warn('export: could not write mbox', { error })
      // Once the file has begun, the download can only stop short, which says it did not finish.
      if (res.headersSent) res.destroy(error)
      else throw error
    }
  })

  // Mail from another app: an .eml, .emlx or mbox file, or Outlook's .pst or .olm named `name`, its content the request's
  // body, into `folder` (see importInto). What is taking long says how far it got, every 250 messages.
  app.post('/api/import', async (req, res) => {
    const { account: accountId, folder, name } = req.query
    const account = getAccount(accountId)
    try {
      const counts = await mail.importInto(account, folder, messagesIn(req as unknown as AsyncIterable<Uint8Array>), {
        name,
        onProgress: (imported) => imported % 250 === 0 && broadcast({ type: 'notice', text: t('Importing… {n} messages so far', { n: imported.toLocaleString(language()) }) }),
      })
      res.json(counts)
    } catch (error) {
      // A file that is not mail is the user's to change, not a failure.
      const refused = (error as Error & { status?: number })
      if (refused.status !== 400) throw error
      res.status(400).json({ error: refused.message })
    } finally {
      broadcast({ type: 'mail', accountId })
    }
  })

  // A backup: the mail of the accounts asked for, or of all, the contacts and the calendars, as asked, into a new folder in
  // the one the user picks. A mailbox is written as it is read, so one of any size fits; the answer says how far it is.
  app.post('/api/export', async (req, res) => {
    if (!desktop?.chooseFolder) return res.status(404).json({ error: t('Exporting is only in the app.') })
    const { format } = req.body
    const include = { mail: req.body.mail === true, contacts: req.body.contacts === true, calendars: req.body.calendars === true }
    if ((format !== 'eml' && format !== 'mbox') || !Object.values(include).some(Boolean)) throw misfit()
    const accounts = req.body.accounts ? req.body.accounts.map((id) => getAccount(id)) : listAccounts().filter((a) => !a.via)
    res.type('application/x-ndjson')
    const say = linesOf(res)
    // Dropped while the folder is asked for, it is not begun once one is picked.
    const stop = new AbortController()
    res.on('close', () => stop.abort())
    const into = await desktop.chooseFolder(t('Export Mail'))
    if (stop.signal.aborted) return
    if (!into) return (say({ declined: true }), res.end())
    try {
      const done = await backup({
        into,
        day: new Date().toISOString().slice(0, 10),
        accounts,
        format,
        include,
        reading: { folders: mail.folders, sources: (account, path, options) => mail.sources(account, path, undefined, options) },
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
    const { account, folder, uid, index } = req.query
    const attachment = (await mail.message(getAccount(account), folder, uid)).attachments[Number(index)]
    if (!attachment) return res.status(404).json({ error: t('No such attachment.') })
    inert(res).attachment(attachmentName(attachment, Number(index))).type(attachment.contentType).send(attachment.content)
  })

  // Save all: every attachment of a message, written into the folder the Mac app asks the user for, with names that
  // clash numbered rather than written over. Cancelled, nothing is saved and `files` is empty.
  app.post('/api/attachments/save', async (req, res) => {
    if (!desktop?.chooseFolder) return res.status(404).json({ error: t('Saving all attachments at once is only in the app.') })
    const { account, folder, uid } = req.body
    // The files the reader lists, not the inline images of its HTML or an invitation's or a report's own parts.
    const attachments = await listedFiles(getAccount(account), await mail.message(getAccount(account), folder, uid))
    if (!attachments.length) return res.status(404).json({ error: t('This message has no attachments.') })
    const into = await desktop.chooseFolder(t('Save All Attachments'))
    if (!into) return res.json({ files: [] })
    res.json({ folder: basename(into), files: await saveFiles(into, attachments) })
  })
  app.post('/api/print', async (req, res) => {
    if (!desktop?.print) return res.status(404).json({ error: t('Printing is only in the app.') })
    await desktop.print(...page(req.body), String(req.body.title ?? 'Message'))
    res.json({})
  })
  app.post('/api/pdf', async (req, res) => {
    if (!desktop?.pdf) return res.status(404).json({ error: t('Saving as PDF is only in the app.') })
    res.type('application/pdf').send(await desktop.pdf(...page(req.body)))
  })
}

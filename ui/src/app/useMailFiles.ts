import type { RefObject } from 'react'
import { apiFile, attachmentUrl, call, emlFile, handOver, importMail, mboxUrl } from '../api'
import { download, downloadBlob } from '../files'
import { failed } from '../toast'
import { useFilePicker } from '../useFilePicker'
import { MAIL_ACCEPT } from '../mail/mailfiles'
import { folderName, NO_FOLDERS, viewedFolder, viewOf } from '../mail/folders'
import { takesMail } from '../../../server/mail/foldernames.ts'
import { number, t, tn } from '../i18n'
import { printDocument, printInFrame } from '../mail/print'
import { messageFileName } from '../../../server/text/filenames.ts'
import { shownFiles, type QuickLook } from '../mail/FileViewer'
import { lookOf } from '../../../server/mail/filekinds.ts'
import { useScreen } from './screen'
import type { ReaderControl } from '../mail/Reader'
import type { Images } from '../mail/reading'
import { isFeed } from '../mail/threadFacts'
import { conversationsName, subjectOf, type Thread } from '../mail/threads'
import { useData } from './data'
import { useList } from './listing'
import { useView } from './view'
import { mailAccountOf } from './sections'
import type { Folder, Message, Summary } from '../../../server/api/mail.ts'
import { HOUR_MS, SECOND_MS } from '../../../server/text/dates.ts'

export function useMailFiles({ reader, images }: { reader: RefObject<ReaderControl | null>; images: Images }) {
  const { openThread, openConversation, latest } = useList()
  const { accounts, nameOf, notify, bodies, desktop, folders, refreshFolders, clearToast } = useData()
  const { view, show } = useView()
  const { setOverlay } = useScreen()
  const showFailure = failed(notify)

  async function showFile(summary: Summary, pick: (files: Attached[]) => Attached | undefined) {
    const { attachments } = await bodies.get(summary)
    const file = pick(attachments)
    if (!file) return false
    const shown = attachments.filter(lookOf)
    if (shown.includes(file)) setOverlay({ name: 'file', files: shownFiles(summary, shown), at: shown.indexOf(file) })
    else if (!desktop.quickLook) downloadEach(summary, [file])
    else await call('POST /api/quicklook', { account: summary.accountId, folder: summary.folder, uid: summary.uid, index: file.index })
    return true
  }
  const showFileNamed = (summary: Summary, name: string) => showFile(summary, (files) => files.find((file) => file.filename === name)).catch(showFailure)
  function showListedFile(summary: Summary, at: number) {
    const listed = summary.files ?? []
    const { name } = listed[at]
    const before = listed.slice(0, at).filter((file) => file.name === name).length
    return showFile(summary, (files) => files.filter((file) => file.filename === name)[before])
  }
  const look: QuickLook = {
    shows: (file) => Boolean(lookOf(file)) || desktop.quickLook,
    open: (summary, index) => showFile(summary, (files) => files.find((file) => file.index === index)).catch(showFailure),
    picture: (url, filename) => setOverlay({ name: 'file', files: [{ filename, url, look: 'picture', saves: false }], at: 0 }),
  }

  function printed(one: boolean) {
    const messages = reader.current?.printable(one).messages ?? []
    return openThread && messages.length ? { subject: subjectOf(openThread.subject), messages } : undefined
  }

  async function pageOf(subject: string, summaries: Summary[]) {
    const messages = await Promise.all(summaries.map((m) => bodies.get(m)))
    return printDocument(subject, summaries.map((summary, i) => ({ summary, message: messages[i], images: images.shows(summary, messages[i]) })))
  }

  const printPage = desktop.tab
    ? ({ html }: Page) => printInFrame(html)
    : desktop.print
      ? (page: Page, title: string) => call('POST /api/print', { ...page, title })
      : undefined

  async function print(one = false) {
    const asked = printed(one)
    if (!asked || !printPage) return
    try {
      await printPage(await pageOf(asked.subject, asked.messages), asked.subject)
    } catch (e) {
      showFailure(e)
    }
  }

  async function savePdf(one = false) {
    const asked = printed(one)
    if (!asked) return
    notify(t('Making the PDF…'))
    try {
      downloadBlob(await apiFile('POST /api/pdf', await pageOf(asked.subject, asked.messages)), messageFileName(asked.subject, 'pdf', t))
      clearToast()
    } catch (e) {
      showFailure(e)
    }
  }

  async function saveEml() {
    const [message] = reader.current?.printable(true).messages ?? []
    if (!message || isFeed(message)) return
    await emlFile(message).then(({ blob, name }) => downloadBlob(blob, name), showFailure)
  }

  function saveMbox(list: Thread[]) {
    const messages = list.filter((thread) => !isFeed(thread)).flatMap((thread) => (thread === openThread ? (openConversation ?? thread.messages) : thread.messages))
    if (!messages.length) return
    const { url, ready } = handOver(messages, conversationsName(list))
    ready.then(() => download(url), showFailure)
  }

  function messageWithFiles() {
    const focused = reader.current?.focused()
    const has = (m?: Summary) => Boolean(m && !isFeed(m) && bodies.ready(m)?.attachments.length)
    return has(focused) ? focused : reader.current?.printable().messages.findLast(has)
  }

  async function saveAttachments(summary = messageWithFiles()) {
    if (!summary) return
    try {
      if (!desktop.saveAll) return downloadEach(summary, (await bodies.get(summary)).attachments)
      const saved = await call('POST /api/attachments/save', { account: summary.accountId, folder: summary.folder, uid: summary.uid })
      if (saved.folder) notify(tn(saved.files.length, 'Saved {n} file to {folder}', 'Saved {n} files to {folder}', { folder: saved.folder }))
    } catch (e) {
      showFailure(e)
    }
  }

  function folderShown() {
    const account = mailAccountOf(view)
    if (!account || view.label || (!view.folder && view.role && view.role !== 'inbox')) return undefined
    const folder = viewedFolder(folders, view)
    return folder && { account, folder, name: folderName(folder) }
  }

  function importIntoChosen(files: File[]) {
    const into = (account: string, folder: Folder) => (show(viewOf(account, folder)), void importFiles(files, { account, folder, name: folderName(folder) }))
    const commands = (accounts ?? []).flatMap(({ id }) =>
      (folders[id] ?? NO_FOLDERS).all.filter(takesMail).map((f) => ({ id: `${id} ${f.path}`, label: folderName(f), group: nameOf(id), run: () => into(id, f) })),
    )
    setOverlay({ name: 'palette', commands, placeholder: t('Import mail into…') })
  }

  async function importFiles(files: File[], into = folderShown()) {
    if (!into || !files.length) return
    try {
      const total = { imported: 0, skipped: 0, failed: 0 }
      let made: string | undefined
      let shown: string | undefined
      for (const file of files) {
        notify(t('Importing {file} into {folder}…', { file: file.name, folder: into.name }), false, HOUR_MS)
        const counts = await importMail(into.account, into.folder.path, file)
        for (const key of ['imported', 'skipped', 'failed'] as const) total[key] += counts[key]
        made = counts.folder ?? made
        shown = counts.shown ?? shown
      }
      let where = into.name
      if (made) {
        where = (await refreshFolders())[into.account]?.at(made)?.name ?? where
        show({ account: into.account, folder: shown ?? made })
      }
      notify(importedNotice(total, where), false, 6 * SECOND_MS)
    } catch (e) {
      notify((e as Error).message, false, 6 * SECOND_MS)
    }
    latest.current.refresh()
  }
  const { open: pickImport, input: importInput } = useFilePicker((files) => void importFiles(files), { multiple: true, accept: MAIL_ACCEPT, label: t('Mail to import') })

  const exportFolder = (account: string, folder: Folder) => download(mboxUrl({ account, folder: folder.path, name: folderName(folder) }))

  return { look, showFileNamed, showListedFile, print, prints: Boolean(printPage), savePdf, saveEml, saveMbox, messageWithFiles, saveAttachments, folderShown, importFiles, importIntoChosen, importInput, pickImport, exportFolder }
}

type Attached = Message['attachments'][number]
type Page = ReturnType<typeof printDocument>

function downloadEach(summary: Summary, files: Attached[]) {
  for (const file of files) download(attachmentUrl(summary, file.index), file.filename)
}

function importedNotice(total: { imported: number; skipped: number; failed: number }, folder: string) {
  const also = [
    total.skipped && t('{n} already there', { n: number(total.skipped) }),
    total.failed && t('{n} refused by the server', { n: number(total.failed) }),
  ].filter(Boolean)
  const imported = tn(total.imported, '{n} message imported into {folder}', '{n} messages imported into {folder}', { n: number(total.imported), folder })
  return `${imported}${also.length ? ` (${also.join(', ')})` : ''}`
}

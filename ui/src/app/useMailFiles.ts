import type { RefObject } from 'react'
import { apiFile, attachmentUrl, call, emlFile, handOver, importMail, mboxUrl } from '../api'
import { download } from '../files'
import { useFilePicker } from '../useFilePicker'
import { MAIL_ACCEPT } from '../mail/mailfiles'
import { folderAt, folderName } from '../mail/folders'
import { locale, t, tn } from '../i18n'
import { printDocument } from '../mail/print'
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
import type { Folder, Message, Summary } from '../../../server/api/mail.js'

export function useMailFiles({ reader, images }: { reader: RefObject<ReaderControl | null>; images: Images }) {
  const { openThread, openConversation, latest } = useList()
  const reload = () => latest.current.refresh()
  const { notify, bodies, desktop, folders, refreshFolders, clearToast } = useData()
  const { view, show } = useView()
  const { setOverlay } = useScreen()
  const canSaveAll = desktop.saveAll

  async function quickLook(summary: Summary, which: (file: Message['attachments'][number]) => boolean) {
    try {
      const { attachments } = await bodies.get(summary)
      const file = attachments.find(which)
      if (!file) return
      const shown = attachments.filter(lookOf)
      if (shown.includes(file)) return setOverlay({ name: 'file', files: shownFiles(summary, shown), at: shown.indexOf(file) })
      if (desktop.quickLook) await call('POST /api/quicklook', { account: summary.accountId, folder: summary.folder, uid: summary.uid, index: file.index })
    } catch (e) {
      notify((e as Error).message)
    }
  }
  const openNamed = (summary: Summary, name: string) => quickLook(summary, (file) => file.filename === name)
  const look: QuickLook = {
    shows: (file) => Boolean(lookOf(file)) || desktop.quickLook,
    open: (summary, index) => quickLook(summary, (file) => file.index === index),
    picture: (url, filename) => setOverlay({ name: 'file', files: [{ filename, url, look: 'picture', saves: false }], at: 0 }),
  }

  async function printable(one: boolean, making = () => {}) {
    const shown = openThread && reader.current?.printable(one)
    if (!openThread || !shown?.messages.length) return
    const subject = subjectOf(openThread.subject)
    making()
    const messages = await Promise.all(shown.messages.map((m) => bodies.get(m)))
    return { subject, page: printDocument(subject, shown.messages.map((summary, i) => ({ summary, message: messages[i], images: images.shows(summary, messages[i]) }))) }
  }

  async function print(one = false) {
    try {
      const made = await printable(one)
      if (made) await call('POST /api/print', { ...made.page, title: made.subject })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  async function savePdf(one = false) {
    try {
      const made = await printable(one, () => notify(t('Making the PDF…')))
      if (!made) return
      saveBlob(await apiFile('POST /api/pdf', made.page), messageFileName(made.subject, 'pdf', t))
      clearToast()
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function saveBlob(blob: Blob, name: string) {
    const href = URL.createObjectURL(blob)
    download(href, name)
    setTimeout(() => URL.revokeObjectURL(href), 60_000)
  }

  async function saveEml() {
    const [message] = reader.current?.printable(true).messages ?? []
    if (!message || isFeed(message)) return
    try {
      const { blob, name } = await emlFile(message)
      saveBlob(blob, name)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function saveMbox(list: Thread[]) {
    const messages = list.filter((thread) => !isFeed(thread)).flatMap((thread) => (thread === openThread ? (openConversation ?? thread.messages) : thread.messages))
    if (!messages.length) return
    const { url, ready } = handOver(messages, conversationsName(list))
    ready.then(() => download(url), (e) => notify((e as Error).message))
  }

  function withFiles() {
    const focused = reader.current?.focused()
    const has = (m?: Summary) => Boolean(m && !isFeed(m) && bodies.ready(m)?.attachments.length)
    return has(focused) ? focused : reader.current?.printable().messages.findLast(has)
  }

  async function saveAttachments(summary = withFiles()) {
    if (!summary) return
    try {
      const message = await bodies.get(summary)
      if (!canSaveAll) {
        for (const a of message.attachments) download(attachmentUrl(summary, a.index), a.filename)
        return
      }
      const saved = await call('POST /api/attachments/save', { account: summary.accountId, folder: summary.folder, uid: summary.uid })
      if (saved.folder) notify(tn(saved.files.length, 'Saved {n} file to {folder}', 'Saved {n} files to {folder}', { folder: saved.folder }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function importFolder() {
    const account = mailAccountOf(view)
    if (!account || view.label || (!view.folder && view.role && view.role !== 'inbox')) return undefined
    const folder = folderAt(folders, view)
    return folder && { account, folder, name: folderName(folder) }
  }

  async function importFiles(files: File[]) {
    const into = importFolder()
    if (!into || !files.length) return
    const total = { imported: 0, skipped: 0, failed: 0 }
    let made: string | undefined
    let shown: string | undefined
    let where = into.name
    try {
      for (const file of files) {
        notify(t('Importing {file} into {folder}…', { file: file.name, folder: into.name }), false, 3_600_000)
        const counts = await importMail(into.account, into.folder.path, file)
        for (const key of ['imported', 'skipped', 'failed'] as const) total[key] += counts[key]
        made = counts.folder ?? made
        shown = counts.shown ?? shown
      }
      if (made) {
        const listed = await refreshFolders()
        where = folderAt(listed, { account: into.account, folder: made })?.name ?? where
        show({ account: into.account, folder: shown ?? made })
      }
      const number = (n: number) => n.toLocaleString(locale())
      const also = [
        total.skipped && t('{n} already there', { n: number(total.skipped) }),
        total.failed && t('{n} refused by the server', { n: number(total.failed) }),
      ].filter(Boolean)
      const imported = tn(total.imported, '{n} message imported into {folder}', '{n} messages imported into {folder}', { n: number(total.imported), folder: where })
      notify(`${imported}${also.length ? ` (${also.join(', ')})` : ''}`, false, 6000)
    } catch (e) {
      notify((e as Error).message, false, 6000)
    }
    reload()
  }
  const { open: pickImport, input: importInput } = useFilePicker(importFiles, { multiple: true, accept: MAIL_ACCEPT, label: t('Mail to import') })

  const exportFolder = (account: string, folder: Folder) => download(mboxUrl({ account, folder: folder.path, name: folderName(folder) }))

  return { look, openNamed, print, savePdf, saveEml, saveMbox, withFiles, saveAttachments, importFolder, importFiles, importInput, pickImport, exportFolder }
}

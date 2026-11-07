import { useRef, type RefObject } from 'react'
import { apiFile, attachmentUrl, call, emlFile, FEEDS, handOver, importMail } from '../api'
import { folderName } from '../mail/folders'
import { locale, t, tn } from '../i18n'
import { pdfName, printDocument } from '../mail/print'
import type { QuickLook } from '../mail/FileViewer'
import { lookOf } from '../../../server/mail/filekinds.ts'
import { useScreen } from './screen'
import type { ReaderControl } from '../mail/Reader'
import type { Images } from '../mail/reading'
import type { View } from '../mail/Sidebar'
import type { Thread } from '../mail/threads'
import { useData } from './data'
import { useList } from './listing'
import { useView } from './view'
import type { Summary } from '../../../server/api/mail.js'

const isFeed = (thread: Thread) => thread.accountId === FEEDS

/** Mail as files: Quick Look, print and Save as PDF, .eml and mbox export, Save all attachments, and importing mail files into the shown folder. */
export function useMailFiles({
  reader,
  images,
  show,
}: {
  reader: RefObject<ReaderControl | null>
  images: Images
  /** Shows a view; picking a view ends any search. */
  show: (view: View) => void
}) {
  const { openThread, openConversation, latestLoad } = useList()
  /** Reloads the list, keeping the pages below the newest. */
  const reload = () => latestLoad.current('merge')
  const { notify, bodies, desktop, folders, refreshFolders, clearToast } = useData()
  const { view } = useView()
  const { setOverlay } = useScreen()
  /** Whether the app can save all attachments into one folder it asks for (desktop only). */
  const canSaveAll = desktop.saveAll

  /** Shows a file in the window where it can, else in the Mac's Quick Look. */
  async function quickLook(summary: Summary, index: number) {
    try {
      const { attachments } = await bodies.get(summary)
      const files = attachments.filter(lookOf)
      const at = files.findIndex((f) => f.index === index)
      if (at >= 0) return setOverlay({ name: 'file', summary, files, at })
      await call('POST /api/quicklook', { account: summary.accountId, folder: summary.folder, uid: summary.uid, index })
    } catch (e) {
      notify((e as Error).message)
    }
  }
  const look: QuickLook = { shows: (file) => Boolean(lookOf(file)) || desktop.quickLook, open: quickLook }

  /**
   * ⌘P prints the open conversation and Save as PDF saves it, as one document with every message (folded or not), or
   * with `one` only the message N and P are on. The desktop app renders it out of sight, then shows the print dialog or
   * produces a PDF that is downloaded like an attachment.
   */
  async function print(as: 'print' | 'pdf', one = false) {
    const printable = openThread && reader.current?.printable(one)
    if (!openThread || !printable?.messages.length) return
    const subject = openThread.subject || t('(no subject)')
    if (as === 'pdf') notify(t('Making the PDF…'))
    try {
      const messages = await Promise.all(printable.messages.map((m) => bodies.get(m)))
      const page = printDocument(subject, printable.messages.map((summary, i) => ({ summary, message: messages[i], images: images.shows(summary, messages[i]) })))
      if (as === 'print') return void (await call('POST /api/print', { ...page, title: subject }))
      const link = document.createElement('a')
      link.href = URL.createObjectURL(await apiFile('POST /api/pdf', page))
      link.download = pdfName(subject)
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
      clearToast()
    } catch (e) {
      notify((e as Error).message)
    }
  }

  // Downloads a file from the server like a PDF.
  function download(url: string) {
    const link = document.createElement('a')
    link.href = url
    // Empty: the browser uses the file name the server sends (the subject or folder name).
    link.download = ''
    link.click()
  }

  /** Saves the message N and P are on as an .eml file. */
  async function saveEml() {
    const [message] = reader.current?.printable(true).messages ?? []
    if (!message || message.accountId === FEEDS) return
    try {
      const { blob, name } = await emlFile(message)
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = name
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Saves conversations as one mbox file; the open conversation contributes all its messages, from any folder. */
  function saveMbox(list: Thread[]) {
    const messages = list.filter((thread) => !isFeed(thread)).flatMap((thread) => (thread === openThread ? (openConversation ?? thread.messages) : thread.messages))
    if (!messages.length) return
    const { url, ready } = handOver(messages, list.length === 1 ? list[0].subject || t('(no subject)') : t('{n} conversations', { n: list.length }))
    ready.then(() => download(url), (e) => notify((e as Error).message))
  }

  /** The message Save all applies to: the one N and P are on, else the latest in the conversation with attachments (among fetched bodies). */
  function withFiles() {
    const focused = reader.current?.focused()
    const has = (m?: Summary) => Boolean(m && m.accountId !== FEEDS && bodies.ready(m)?.attachments.length)
    return has(focused) ? focused : reader.current?.printable().messages.findLast(has)
  }

  /**
   * Save all: saves every attachment of a message into one folder. The desktop app asks for the folder (starting at
   * Downloads) and numbers files that already exist instead of overwriting them. In a browser each attachment is downloaded separately.
   */
  async function saveAttachments(summary = withFiles()) {
    if (!summary) return
    try {
      const message = await bodies.get(summary)
      if (!canSaveAll) {
        for (const a of message.attachments) {
          const link = document.createElement('a')
          link.href = attachmentUrl(summary, a.index)
          link.download = a.filename
          link.click()
        }
        return
      }
      const saved = await call('POST /api/attachments/save', { account: summary.accountId, folder: summary.folder, uid: summary.uid })
      if (saved.folder) notify(tn(saved.files.length, 'Saved {n} file to {folder}', 'Saved {n} files to {folder}', { folder: saved.folder }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** The shown folder as an import target; undefined for All accounts, feeds and role views other than the inbox. */
  function importFolder() {
    if (!view.account || view.account === FEEDS || (!view.folder && view.role && view.role !== 'inbox')) return undefined
    // An account view without a folder is its inbox.
    const folder = folders[view.account]?.find((f) => (view.folder ? f.path === view.folder : f.role === 'inbox'))
    return folder && { account: view.account, folder, name: folderName(folder) }
  }

  /**
   * Imports .eml, .emlx and mbox files into the shown folder, one file at a time. Mail already in the folder is
   * skipped, so re-importing adds only what is new. Outlook archives (.pst, .olm) go into a new folder named after the
   * file, keeping their own folders; the one that received the most mail is shown afterwards.
   */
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
        where = listed[into.account]?.find((f) => f.path === made)?.name ?? where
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
  const importInput = useRef<HTMLInputElement>(null)

  return { look, print, download, saveEml, saveMbox, withFiles, saveAttachments, importFolder, importFiles, importInput }
}

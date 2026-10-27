import { useRef, type RefObject } from 'react'
import { api, apiFile, attachmentUrl, call, emlFile, FEEDS, importMail, mboxOf, type Folder, type Summary } from '../api'
import type { Bodies } from '../mail/bodies'
import { folderName } from '../mail/folders'
import { locale, t, tn } from '../i18n'
import { pdfName, printDocument } from '../mail/print'
import type { ReaderControl } from '../mail/Reader'
import type { View } from '../mail/Sidebar'
import type { Thread } from '../mail/threads'
import type { Shared } from './shared'

const isFeed = (t: Thread) => t.accountId === FEEDS

/**
 * Mail as files: Quick Look, printing and Save as PDF, .eml and mbox, Save all of a message's attachments, and importing
 * files of mail into the folder shown.
 */
export function useMailFiles({
  notify,
  openThread,
  openConversation,
  reader,
  bodies,
  canSaveAll,
  view,
  folders,
  refreshFolders,
  show,
  reload,
  clearToast,
}: Pick<Shared, 'notify'> & {
  openThread: Thread | null
  openConversation: Summary[] | null
  reader: RefObject<ReaderControl | null>
  bodies: Bodies
  /** Whether the Mac app saves all of a message's attachments into one folder it asks for. */
  canSaveAll?: boolean
  view: View
  folders: Record<string, Folder[]>
  refreshFolders: () => Promise<Record<string, Folder[]>>
  /** A view picked, which ends a search. */
  show: (view: View) => void
  /** Loads the list again, keeping what is below its newest page. */
  reload: () => void
  clearToast: () => void
}) {
  async function quickLook(summary: Summary, index: number) {
    try {
      await call('POST /api/quicklook', { account: summary.accountId, folder: summary.folder, uid: summary.uid, index })
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /**
   * ⌘P prints the conversation being read, and Save as PDF saves it, as a page of its own: every message, folded or
   * not, or with `one` only the one N and P are on. The Mac app renders it out of sight and shows the print dialog, or
   * makes the PDF, which is downloaded as attachments are, and so saved where the save dialog says.
   */
  async function print(as: 'print' | 'pdf', one = false) {
    const printable = openThread && reader.current?.printable(one)
    if (!openThread || !printable?.messages.length) return
    const subject = openThread.subject || t('(no subject)')
    if (as === 'pdf') notify(t('Making the PDF…'))
    try {
      const messages = await Promise.all(printable.messages.map((m) => bodies.get(m)))
      const page = printDocument(subject, printable.messages.map((summary, i) => ({ summary, message: messages[i], images: printable.images(summary, messages[i]) })))
      if (as === 'print') return void (await api('print', { ...page, title: subject }))
      const link = document.createElement('a')
      link.href = URL.createObjectURL(await apiFile('pdf', page))
      link.download = pdfName(subject)
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
      clearToast()
    } catch (e) {
      notify((e as Error).message)
    }
  }

  // Mail to keep, or to take to another app, is downloaded as a PDF is, and saved where the save dialog says.
  function download(url: string) {
    const link = document.createElement('a')
    link.href = url
    // Empty, it takes the name the server gives: the subject's, or the folder's.
    link.download = ''
    link.click()
  }

  /** Saves the message N and P are on as an .eml file, which every mail app opens. */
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

  /** Saves conversations as one mbox file: every message of the one open, from whatever folder, or of those picked. */
  function saveMbox(list: Thread[]) {
    const messages = list.filter((t) => !isFeed(t)).flatMap((t) => (t === openThread ? (openConversation ?? t.messages) : t.messages))
    if (!messages.length) return
    const { url, ready } = mboxOf(messages, list.length === 1 ? list[0].subject || t('(no subject)') : t('{n} conversations', { n: list.length }))
    ready.then(() => download(url), (e) => notify((e as Error).message))
  }

  /**
   * The message whose attachments Save all saves: the one N and P are on, or else the latest of the conversation that
   * has any, as far as the bodies fetched show.
   */
  function withFiles() {
    const focused = reader.current?.focused()
    const has = (m?: Summary) => Boolean(m && m.accountId !== FEEDS && bodies.ready(m)?.attachments.length)
    return has(focused) ? focused : reader.current?.printable().messages.findLast(has)
  }

  /**
   * Save all: every attachment of a message into one folder, as Apple Mail's Save All… does. The app asks which,
   * Downloads to begin with, and gives a file the folder has already a number rather than writing over it. A browser
   * downloads each one, as clicking it would.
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
      const saved = await api<{ folder?: string; files: string[] }>('attachments/save', { account: summary.accountId, folder: summary.folder, uid: summary.uid })
      if (saved.folder) notify(tn(saved.files.length, 'Saved {n} file to {folder}', 'Saved {n} files to {folder}', { folder: saved.folder }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** The folder shown, where mail is imported to: one account's, not All accounts' or a feed's. */
  function importFolder() {
    if (!view.account || view.account === FEEDS || (!view.folder && view.role && view.role !== 'inbox')) return undefined
    // An account's view without a folder is its inbox.
    const folder = folders[view.account]?.find((f) => (view.folder ? f.path === view.folder : f.role === 'inbox'))
    return folder && { account: view.account, folder, name: folderName(folder) }
  }

  /**
   * Imports files of mail, .eml, .emlx and mbox, as other mail apps export it, into the folder shown, one file after
   * another. Mail the folder has already is left out, so a file imported again adds only what is new. Outlook's archives,
   * .pst and .olm, go into a folder named after the file, with their own folders in it; the one that took the most shows.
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

  return { quickLook, print, download, saveEml, saveMbox, withFiles, saveAttachments, importFolder, importFiles, importInput }
}

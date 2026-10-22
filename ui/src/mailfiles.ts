/** Files of mail by their names: .eml, Apple Mail's .emlx, mbox files as .mbox or .mbx, and Outlook's .pst, .ost and .olm. */
export const MAIL_FILE = /\.(eml|emlx|mbox|mbx|pst|ost|olm)$/i
/** What the file picker for importing offers; Thunderbird's mbox files have no extension, so any file may be picked too. */
export const MAIL_ACCEPT = '.eml,.emlx,.mbox,.mbx,.pst,.ost,.olm,message/rfc822,application/mbox,application/vnd.ms-outlook'

/** A name for a file of mail, as the server gives it: the subject, without what the file system refuses, and `ext`. */
export function fileName(subject: string, ext: string) {
  const name = subject.replace(/[/\\:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).trim()
  return `${name || 'Message'}.${ext}`
}

/** Whether files being dragged look like mail, by the kinds the Mac gives them before they are dropped: folders have none. */
export const draggingMail = (data: DataTransfer | null) =>
  Boolean(data?.items.length) && [...data!.items].every((i) => i.kind === 'file' && ['message/rfc822', 'application/mbox', 'application/vnd.ms-outlook', ''].includes(i.type))

/**
 * The mail in what was dropped: .eml, .emlx and mbox files, and those in folders, as Apple Mail exports a mailbox, a folder
 * named Inbox.mbox with its mail in a file named mbox, beside others of its own. Null when anything else was dropped, which
 * then starts a message with it attached. It must be called while the drop is handled: the browser lets go of what was
 * dropped after.
 */
export function droppedMail(data: DataTransfer): Promise<File[] | null> {
  const entries = [...data.items].map((i) => i.webkitGetAsEntry?.() ?? null)
  // Without entries, as in tests, the files alone.
  if (entries.some((e) => !e)) {
    const files = [...data.files]
    return Promise.resolve(files.length && files.every((f) => MAIL_FILE.test(f.name)) ? files : null)
  }
  return (async () => {
    const found: File[][] = await Promise.all(entries.map((e) => mailIn(e!)))
    return found.every((f) => f.length) ? found.flat() : null
  })()
}

async function mailIn(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    if (!MAIL_FILE.test(entry.name)) return []
    return [await fileOf(entry as FileSystemFileEntry)]
  }
  const children = await childrenOf(entry as FileSystemDirectoryEntry)
  // Apple Mail's export: the file named mbox in a folder named …mbox, under the folder's name.
  const own = /\.mbox$/i.test(entry.name) ? children.find((c) => c.isFile && c.name === 'mbox') : undefined
  const files = own ? [await fileOf(own as FileSystemFileEntry).then((f) => new File([f], entry.name, { type: f.type }))] : []
  for (const child of children) if (child !== own) files.push(...(await mailIn(child)))
  return files
}

const fileOf = (entry: FileSystemFileEntry) => new Promise<File>((resolve, reject) => entry.file(resolve, reject))

async function childrenOf(entry: FileSystemDirectoryEntry) {
  const reader = entry.createReader()
  const all: FileSystemEntry[] = []
  // A folder's entries come a hundred or so at a time, until none are left.
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (!some.length) return all.sort((a, b) => a.name.localeCompare(b.name))
    all.push(...some)
  }
}

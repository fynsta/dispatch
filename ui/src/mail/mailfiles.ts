/** Mail file extensions: .eml, Apple Mail's .emlx, .mbox/.mbx, and Outlook's .pst, .ost and .olm. */
export const MAIL_FILE = /\.(eml|emlx|mbox|mbx|pst|ost|olm)$/i
/** Accept list for the import file picker; Thunderbird's mbox files have no extension, so any file can be picked too. */
export const MAIL_ACCEPT = '.eml,.emlx,.mbox,.mbx,.pst,.ost,.olm,message/rfc822,application/mbox,application/vnd.ms-outlook'

/** A file name for a message: the subject with characters file systems reject removed, plus `ext`; matches the server's naming. */
export function fileName(subject: string, ext: string) {
  return `${safeName(subject) || 'Message'}.${ext}`
}

/** `name` without what a file name may not hold on any system (slashes, colons…), shortened to 120 characters. */
export const safeName = (name: string) =>
  name.replace(/[/\\:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).trim()

/** Whether dragged files look like mail, judged by the MIME types available before the drop (folders have none). */
export const draggingMail = (data: DataTransfer | null) =>
  Boolean(data?.items.length) && [...data!.items].every((i) => i.kind === 'file' && ['message/rfc822', 'application/mbox', 'application/vnd.ms-outlook', ''].includes(i.type))

/**
 * The mail files in a drop: .eml, .emlx and mbox files, also inside folders (Apple Mail exports a mailbox as a folder
 * Inbox.mbox containing a file named mbox). Null if anything else was dropped, which then starts a message with it
 * attached. Must be called synchronously during the drop event: the browser releases the dropped data afterwards.
 */
export function droppedMail(data: DataTransfer): Promise<File[] | null> {
  const entries = [...data.items].map((i) => i.webkitGetAsEntry?.() ?? null)
  // Without entries (as in tests), fall back to the plain files.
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
  // Apple Mail's export: the file named mbox inside a folder named …mbox, taken under the folder's name.
  const own = /\.mbox$/i.test(entry.name) ? children.find((c) => c.isFile && c.name === 'mbox') : undefined
  const files = own ? [await fileOf(own as FileSystemFileEntry).then((f) => new File([f], entry.name, { type: f.type }))] : []
  for (const child of children) if (child !== own) files.push(...(await mailIn(child)))
  return files
}

const fileOf = (entry: FileSystemFileEntry) => new Promise<File>((resolve, reject) => entry.file(resolve, reject))

async function childrenOf(entry: FileSystemDirectoryEntry) {
  const reader = entry.createReader()
  const all: FileSystemEntry[] = []
  // readEntries returns a batch (about a hundred) at a time; keep reading until it returns none.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (!batch.length) return all.sort((a, b) => a.name.localeCompare(b.name))
    all.push(...batch)
  }
}

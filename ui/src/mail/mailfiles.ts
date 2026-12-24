const MAIL_FILE = /\.(eml|emlx|mbox|mbx|pst|ost|olm)$/i
// Thunderbird's mbox files have no extension, so the picker also takes any file.
export const MAIL_ACCEPT = '.eml,.emlx,.mbox,.mbx,.pst,.ost,.olm,message/rfc822,application/mbox,application/vnd.ms-outlook'

export const isMailName = (name: string) => MAIL_FILE.test(name)

export const draggingMail = (data: DataTransfer | null) =>
  Boolean(data?.items.length) && [...data!.items].every((i) => i.kind === 'file' && ['message/rfc822', 'application/mbox', 'application/vnd.ms-outlook', ''].includes(i.type))

// Must be called synchronously during the drop event: the browser releases the dropped data afterwards.
export function droppedMail(data: DataTransfer): Promise<File[] | null> {
  const entries = [...data.items].map((i) => i.webkitGetAsEntry?.() ?? null)
  if (entries.some((e) => !e)) {
    const files = [...data.files]
    return Promise.resolve(files.length && files.every((f) => isMailName(f.name)) ? files : null)
  }
  return (async () => {
    const found: File[][] = await Promise.all(entries.map((e) => mailIn(e!)))
    return found.every((f) => f.length) ? found.flat() : null
  })()
}

async function mailIn(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    if (!isMailName(entry.name)) return []
    return [await fileOf(entry as FileSystemFileEntry)]
  }
  const children = await childrenOf(entry as FileSystemDirectoryEntry)
  // Apple Mail exports a mailbox as a folder named …mbox holding a file named mbox.
  const own = /\.mbox$/i.test(entry.name) ? children.find((c) => c.isFile && c.name === 'mbox') : undefined
  const files = own ? [await fileOf(own as FileSystemFileEntry).then((f) => new File([f], entry.name, { type: f.type }))] : []
  for (const child of children) if (child !== own) files.push(...(await mailIn(child)))
  return files
}

const fileOf = (entry: FileSystemFileEntry) => new Promise<File>((resolve, reject) => entry.file(resolve, reject))

async function childrenOf(entry: FileSystemDirectoryEntry) {
  const reader = entry.createReader()
  const all: FileSystemEntry[] = []
  for (;;) {
    // readEntries returns a batch (about a hundred) at a time.
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (!batch.length) return all.sort((a, b) => a.name.localeCompare(b.name))
    all.push(...batch)
  }
}

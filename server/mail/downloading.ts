const foldersOf: Map<string, Set<string>> = new Map()
let changed = () => {}

export const onDownloading = (tell: () => void) => void (changed = tell)

export const downloadingAccounts = () => [...foldersOf.keys()]

export const isDownloading = (accountId: string, paths: string[]) => paths.some((path) => foldersOf.get(accountId)?.has(path))

export function startDownloading(accountId: string, path: string) {
  const folders = foldersOf.get(accountId)
  if (folders) return void folders.add(path)
  foldersOf.set(accountId, new Set([path]))
  changed()
}

export function endDownloading(accountId: string, path: string) {
  const folders = foldersOf.get(accountId)
  if (folders?.delete(path) && !folders.size) endAllDownloading(accountId)
}

export function endAllDownloading(accountId: string) {
  if (foldersOf.delete(accountId)) changed()
}

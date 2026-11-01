// yauzl comes without types: only what Dispatch uses, which is reading the entries of a ZIP one by one.
declare module 'yauzl' {
  import type { EventEmitter } from 'node:events'
  export type ZipFile = EventEmitter & {
    readEntry(): void
    openReadStream(entry: unknown, done: (error: Error | null, stream: AsyncIterable<Buffer>) => void): void
    close(): void
  }
  const yauzl: {
    open(path: string, options: { lazyEntries?: boolean; autoClose?: boolean }, done: (error: Error | null, zip: ZipFile) => void): void
  }
  export default yauzl
}

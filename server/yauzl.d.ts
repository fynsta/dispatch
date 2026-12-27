declare module 'yauzl' {
  export type ZipEntry = { fileName: string }
  export type ZipFile = {
    eachEntry(): AsyncIterable<ZipEntry>
    openReadStreamPromise(entry: ZipEntry): Promise<AsyncIterable<Buffer>>
    close(): void
  }
  const yauzl: {
    openPromise(path: string, options: { autoClose: boolean }): Promise<ZipFile>
    fromBufferPromise(buffer: Buffer): Promise<ZipFile>
  }
  export default yauzl
}

import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { numbered, safeName } from '../text/filenames.ts'

/*
 * Writing files beside others without overwriting any: a name that is taken gets a number like the Finder's copies
 * ("report 2.pdf", "report 3.pdf"). Save all writes a message's attachments this way.
 */

/**
 * Makes `name`, or the first of "name 2", "name 3"… (from the `from`th) not taken, with `make`, which must fail with
 * EEXIST rather than replace what is there; resolves to the name made.
 */
export async function freshName(name: string, make: (name: string) => Promise<unknown>, from = 1): Promise<string> {
  for (let n = from; ; n++) {
    try {
      await make(numbered(name, n))
      return numbered(name, n)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

/** Writes `content` into `folder` as `name`, numbered where the name is taken, even by another app at the same moment; resolves to the name used. */
export const writeFresh = (folder: string, name: string, content: string | Uint8Array, from = 1) =>
  freshName(name, (fresh) => writeFile(join(folder, fresh), content, { flag: 'wx' }), from)

/** Writes `files` into `folder`; resolves to the names they were saved under. */
export async function saveFiles(folder: string, files: { filename?: string | null; content: Buffer }[]) {
  const saved = []
  for (const [i, file] of files.entries()) saved.push(await writeFresh(folder, safeName(file.filename, `attachment-${i + 1}`), file.content))
  return saved
}

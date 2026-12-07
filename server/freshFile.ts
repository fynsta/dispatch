import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { numbered } from './text/filenames.ts'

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

export const writeFresh = (folder: string, name: string, content: string | Uint8Array, from = 1) =>
  freshName(name, (fresh) => writeFile(join(folder, fresh), content, { flag: 'wx' }), from)

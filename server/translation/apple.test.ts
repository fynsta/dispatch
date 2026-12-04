import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { languages, translate } from './apple.ts'

const built = join(import.meta.dirname, '..', '..', 'dist', 'helper', 'dispatch-translate')
describe.skipIf(process.platform !== 'darwin' || !existsSync(built))('Apple’s translation', () => {
  it('names the languages it has', async () => {
    vi.stubEnv('DISPATCH_TRANSLATE_HELPER', built)
    expect(await languages()).toEqual(expect.arrayContaining(['de', 'en', 'fr']))
    await expect(translate({ texts: ['Γεια σου, τι κάνεις;'], to: 'en', from: 'el' }, () => {}, new AbortController().signal)).rejects.toThrow('Apple’s translation can’t translate this message.')
    vi.unstubAllEnvs()
  })
})

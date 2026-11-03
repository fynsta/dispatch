import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { languages, translate } from './apple.ts'

// The real helper, where it is built on a Mac with macOS 26: what it says doesn't depend on which languages this Mac has downloaded.
const built = join(import.meta.dirname, '..', '..', 'dist', 'helper', 'dispatch-translate')
describe.skipIf(process.platform !== 'darwin' || !existsSync(built))('Apple’s translation', () => {
  it('names the languages it has, and refuses a language it doesn’t', async () => {
    vi.stubEnv('DISPATCH_TRANSLATE_HELPER', built)
    expect(await languages()).toEqual(expect.arrayContaining(['de', 'en', 'fr']))
    await expect(translate('Γεια σου, τι κάνεις;', 'en', 'el')).rejects.toThrow('Apple’s translation can’t translate this message.')
    vi.unstubAllEnvs()
  })
})

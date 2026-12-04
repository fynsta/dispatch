import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { helper } from './helper.ts'
import { translateFile } from '../../test/fake-translate.ts'

const words = () => ({ unreachable: (error) => error, slow: 'slow', silent: 'silent' })

function translatorAnsweringEvery(wait) {
  vi.stubEnv('DISPATCH_TRANSLATE_HELPER', join(import.meta.dirname, '..', '..', 'test', 'fake-translate.ts'))
  vi.stubEnv('DISPATCH_FAKE_TRANSLATE', translateFile(join(mkdtempSync(join(tmpdir(), 'dispatch-helper-')), 'translate.json'), { wait }))
  return helper('dispatch-translate', 'DISPATCH_TRANSLATE_HELPER', words, 1500)
}

describe('a helper', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('keeps going while it keeps answering', async () => {
    const lines = []
    await translatorAnsweringEvery(500).stream('translate', { texts: ['a', 'b', 'c', 'd', 'e'], to: 'de' }, (line) => lines.push(line))
    expect(lines.map(({ text }) => text)).toEqual(['[de] a', '[de] b', '[de] c', '[de] d', '[de] e'])
  })

  it('gives up once it goes quiet', async () => {
    await expect(translatorAnsweringEvery(2500).run('translate', { texts: ['a'], to: 'de' })).rejects.toThrow('slow')
  })
})

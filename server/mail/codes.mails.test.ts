import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { codeOf } from './codes.ts'

const dir = new URL('../../test/codes/', import.meta.url)
const mails = readdirSync(dir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.slice(0, -'.json'.length))

describe('codeOf, on real mail', () => {
  it.each(mails)('%s', (name) => {
    const { subject, text = '', code } = JSON.parse(readFileSync(new URL(`${name}.json`, dir), 'utf8'))
    const html = existsSync(new URL(`${name}.html`, dir)) ? readFileSync(new URL(`${name}.html`, dir), 'utf8') : ''
    expect(codeOf({ subject, text, html })).toBe(code)
  })
})

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { codeOf } from './codes.js'

/*
 * Real mail, with the one-time code a reader would copy from it as codeOf reads it (test/codes/<name>.json), or none: a
 * sign-in's, a verification's, a booking's PIN (which sources.js leaves out beside the booking), and mail that only says
 * "code" of something else, as a postal code or a company's in a footer, a booking reference, a discount code, a
 * meeting's passcode, or a code in a link. Each is a real mail with its people, addresses, codes, numbers and links
 * swapped for others (scripts/mail-fixtures.mjs), its markup and how it sets text out kept.
 */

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

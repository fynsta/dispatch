import { afterEach, describe, expect, it } from 'vitest'
import { setLanguage } from '../text/words.ts'
import { noFolder } from './folders.ts'

afterEach(() => setLanguage('en'))

describe('an account without a folder', () => {
  const account = { email: 'anna@example.com' } as Parameters<typeof noFolder>[0]

  it('names the folder as the sidebar does', () => {
    expect(noFolder(account, 'archive').message).toBe('anna@example.com has no Done folder.')
    expect(noFolder(account, 'all').message).toBe('anna@example.com has no All Mail folder.')
    setLanguage('de')
    expect(noFolder(account, 'archive').message).toBe('anna@example.com hat keinen Ordner „Erledigt“.')
  })

  it('names the account as the window does, by its label', () => {
    expect(noFolder({ ...account, label: 'Work' }, 'archive').message).toBe('Work has no Done folder.')
  })
})

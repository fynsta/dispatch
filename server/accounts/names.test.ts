import { describe, expect, it } from 'vitest'
import { accountDetail, accountName, shortName } from './names.ts'

const home = { email: 'me@example.com' }
const work = { email: 'me@work.org' }
const other = { email: 'two@example.com' }

describe('what an account is called', () => {
  it('calls an account by its label, else its address', () => {
    expect(accountName(home)).toBe('me@example.com')
    expect(accountName({ ...home, label: 'Home' })).toBe('Home')
  })

  it('calls an account in short by its label, else its domain, else its address', () => {
    expect(shortName(home, [home, work])).toBe('example.com')
    expect(shortName(home, [home, work, other])).toBe('me@example.com')
    expect(shortName({ ...home, label: 'Home' }, [home, other])).toBe('Home')
  })

  it('details a labelled account with its address first', () => {
    expect(accountDetail(home, 'IMAP')).toBe('IMAP')
    expect(accountDetail({ ...home, label: 'Home' }, 'IMAP')).toBe('me@example.com · IMAP')
  })
})

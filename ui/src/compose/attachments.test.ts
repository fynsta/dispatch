import { expect, it } from 'vitest'
import { blankDraft } from './drafts'
import { filesToShed } from './attachments'

it('sheds no more files than it takes when a size is unknown', () => {
  const file = (filename: string, bytes: number, size = bytes) => ({ filename, contentType: 'application/pdf', size, content: 'A'.repeat((bytes * 4) / 3) })
  const attachments = [file('small.pdf', 300), file('unknown.pdf', 3000, 0)]
  expect(filesToShed({ ...blankDraft('me'), attachments }, 1000).map((f) => f.filename)).toEqual(['unknown.pdf'])
})

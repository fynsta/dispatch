import { beforeEach, describe, expect, it, vi } from 'vitest'

import { standIn } from '../../test/stand-in.ts'
import * as apis from '../accounts/apis.ts'
import { webpageOf } from './handoff.ts'

vi.mock('../accounts/apis.ts', { spy: true })
const graph = vi.mocked(apis.graphMessages)

beforeEach(() => {
  graph.mockReset()
  standIn(apis, { graphMessages: async () => [] })
})

describe('the page Handoff offers a device without Dispatch', () => {
  it('is Gmail’s search for the Message-ID, in the account signed in as', async () => {
    expect(await webpageOf({ id: 'g', kind: 'google', email: 'me@gmail.com' }, '<abc+1@mail.gmail.com>')).toBe(
      'https://mail.google.com/mail/u/me%40gmail.com/#search/rfc822msgid%3Aabc%2B1%40mail.gmail.com',
    )
  })

  it('is the link Outlook gives the message, asked of Graph once', async () => {
    graph.mockResolvedValue([{ webLink: 'https://outlook.office365.com/owa/?ItemID=AAMk&exvsurl=1&viewmodel=ReadMessageItem' }])
    const account = { id: 'm', kind: 'microsoft', email: 'me@work.example' }
    expect(await webpageOf(account, '<it’s@work.example>')).toBe('https://outlook.office365.com/owa/?ItemID=AAMk&exvsurl=1&viewmodel=ReadMessageItem')
    expect(await webpageOf(account, '<it’s@work.example>')).toBe('https://outlook.office365.com/owa/?ItemID=AAMk&exvsurl=1&viewmodel=ReadMessageItem')
    expect(graph).toHaveBeenCalledTimes(1)
    expect(graph).toHaveBeenCalledWith(account, 'it’s@work.example', { select: 'webLink' })
  })

  it('is none where Graph can’t say, asked again next time, nor for other hosts', async () => {
    graph.mockRejectedValueOnce(new Error('Forbidden')).mockResolvedValueOnce([])
    const account = { id: 'm2', kind: 'microsoft', email: 'me@work.example' }
    expect(await webpageOf(account, '<x@y>')).toBeNull()
    expect(await webpageOf(account, '<x@y>')).toBeNull()
    expect(graph).toHaveBeenCalledTimes(2)
    expect(await webpageOf({ id: 'i', kind: 'password', email: 'me@icloud.com' }, '<x@y>')).toBeNull()
  })
})

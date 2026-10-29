import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { day, mail } from '../../test/fake-backend'
import { ben, inbox, press, rows, start } from '../../test/app'

// Conversations that branch, someone answering an earlier message than the newest: in the reader, laid out by time, as a
// tree or in lanes, and in the list, a row each or with their messages, as Settings → Appearance has them.

afterEach(() => vi.restoreAllMocks())

/** Lunch on Friday?, with Ben answering Anna's first message after she and I had gone on. */
function branched(appearance = {}) {
  const server = inbox()
  server.mail.push(mail({ subject: 'Re: Lunch on Friday?', messageId: '<lunch-4@test>', parents: ['<lunch-1@test>'], from: ben, date: day(15) }))
  server.settings = { appearance }
  return server
}

const lunch = () => rows().find((r) => r.textContent?.includes('Lunch on Friday?'))!
const messages = () => [...document.querySelectorAll<HTMLElement>('.conversation .reader-message')]
const names = () => messages().map((m) => m.querySelector('strong')?.textContent)

async function read(appearance = {}) {
  const server = await start(branched(appearance))
  await waitFor(() => expect(lunch()).toBeDefined())
  fireEvent.click(lunch())
  await waitFor(() => expect(messages()).toHaveLength(4))
  return server
}

describe('the reader', () => {
  it('lays a branch out by time, saying above a reply which earlier message it answers, and goes there on a click', async () => {
    await read()
    expect(names()).toEqual(['Anna Schmidt', 'Me', 'Anna Schmidt', 'Ben Okafor'])
    const lines = [...document.querySelectorAll('.in-reply-to')]
    expect(lines.map((l) => l.querySelector('.to')?.textContent)).toEqual(['to Anna Schmidt'])
    fireEvent.click(lines[0])
    await waitFor(() => expect(document.querySelector('[data-focused] strong')?.textContent).toBe('Anna Schmidt'))
    expect(document.querySelector('[data-focused]')).toBe(messages()[0])
  })

  it('lays it out as a tree, replies under what they answer, and N goes in that order', async () => {
    await read({ conversation: 'tree' })
    expect(names()).toEqual(['Anna Schmidt', 'Me', 'Anna Schmidt', 'Ben Okafor'])
    expect(messages().map((m) => m.style.getPropertyValue('--depth') || '0')).toEqual(['0', '1', '2', '1'])
    expect(document.querySelector('.in-reply-to')).toBeNull()
  })

  it('lays it out in lanes, the branch in one of its own', async () => {
    await read({ conversation: 'lanes' })
    expect(messages().map((m) => m.dataset.lane)).toEqual(['0', '0', '0', '1'])
  })
})

describe('the list', () => {
  it('shows the newest of each branch with something unread, a row each', async () => {
    await start(branched())
    await waitFor(() => expect(lunch().querySelectorAll('.tip')).toHaveLength(2))
    expect([...lunch().querySelectorAll('.tip strong')].map((t) => t.textContent)).toEqual(['Ben', 'Anna'])
    expect(lunch().querySelector('.line .snippet')).toBeNull()
  })

  it('shows one snippet where only one branch has something unread', async () => {
    const server = branched()
    server.mail.find((m) => m.messageId === '<lunch-3@test>')!.seen = true
    await start(server)
    await waitFor(() => expect(lunch()).toBeDefined())
    expect(lunch().querySelector('.tip')).toBeNull()
    expect(lunch().querySelector('.line .snippet')).not.toBeNull()
  })

  it('opens out the selected conversation to its messages, newest first, and opens at the one clicked', async () => {
    await start(branched({ listing: 'messages' }))
    // The newest conversation, selected as the list opens.
    const listed = () => [...document.querySelectorAll<HTMLElement>('.row-message .row-message-who')].map((w) => w.textContent)
    await waitFor(() => expect(listed()).toEqual(['Ben Okafor', 'Anna Schmidt', 'me', 'Anna Schmidt']))
    expect(within(lunch()).getByRole('button', { name: 'Hide its messages' })).toHaveAttribute('aria-expanded', 'true')
    press('ArrowLeft')
    await waitFor(() => expect(listed()).toEqual([]))
    press('ArrowRight')
    await waitFor(() => expect(listed()).toHaveLength(4))
    fireEvent.click(screen.getAllByRole('option').find((o) => o.classList.contains('row-message') && o.textContent?.startsWith('me'))!)
    await waitFor(() => expect(messages()).toHaveLength(4))
    expect(document.querySelector('[data-focused] strong')?.textContent).toBe('Me')
  })

  it('goes to another message of the conversation being read, open, as it is clicked in the list beside it', async () => {
    await start(branched({ listing: 'messages', readingPane: 'right' }))
    const row = (who: string) => [...document.querySelectorAll<HTMLElement>('.row-message')].filter((o) => o.textContent?.startsWith(who)).at(-1)!
    await waitFor(() => expect(row('me')).toBeDefined())
    fireEvent.click(row('me'))
    await waitFor(() => expect(messages()).toHaveLength(4))
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    // The oldest, Anna's first message, folded as one read and not the newest.
    fireEvent.click(row('Anna'))
    await waitFor(() => expect(messages()[0].hasAttribute('data-focused')).toBe(true))
    expect(messages()[0].querySelector('.meta') !== null).toBe(true)
    expect(scrolled.mock.contexts.includes(messages()[0])).toBe(true)
  })

  it('lists no messages below the rows a row each', async () => {
    await start(branched())
    await waitFor(() => expect(lunch()).toHaveAttribute('aria-selected', 'true'))
    expect(document.querySelector('.row-messages')).toBeNull()
    expect(lunch().querySelector('.opener')).toBeNull()
  })
})

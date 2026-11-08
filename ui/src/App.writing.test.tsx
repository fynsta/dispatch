import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, emit, FakeServer, FOLDERS, mail, Refusal } from '../../test/fake-backend'
import type { RichText } from './compose/Editor'
import { parse } from './times'
import { me, anna, ben, shop, self, inbox, files, twoAccounts, start, rows, subjects, selected, toast, title, press, go, reading, focusedAsShown, paletteItems, field, body, chips, chipNames, arriving, itemsOf, inSentence, header, palette, item, command, typeInPalette, sidebar, openFolder, runCommand, toasted, folderItems, searchField } from '../../test/app'
import { recipientsIn } from '../../test/recipients.ts'

// Writing and sending: the composer, Undo, drafts in windows of their own, templates, and mail sent offline.

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('writing', () => {
  it('composes from the first account with its signature', async () => {
    const server = inbox()
    server.settings = { signatures: { a1: 'Me\nExample Inc.' } }
    await start(server)
    await waitFor(() => expect(server.requests('GET settings')).toHaveLength(1))
    press('c')
    expect(screen.getByText('New message')).toBeInTheDocument()
    expect(body()).toHaveValue('\n\n-- \nMe\nExample Inc.')
  })

  it('composes from the shown account', async () => {
    await start(twoAccounts())
    openFolder('me@work.org')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    press('c')
    expect(field('From')).toHaveValue('a2')
  })

  it('ignores the keys while the composer is open', async () => {
    const server = await start()
    press('c')
    press('e')
    press('j')
    press('#')
    expect(server.requests('POST move')).toHaveLength(0)
    expect(selected()).toBe('Quarterly numbers')
  })

  it('replies to the newest message of a conversation with R', async () => {
    const server = await start()
    press('j')
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Lunch on Friday?'))
    const lunch3 = server.mail.find((m) => m.messageId === '<lunch-3@test>')!
    expect(server.requests('GET message').map((r) => r.params.get('uid'))).toContain(String(lunch3.uid))
    expect(recipientsIn('To')).toBe('Anna Schmidt <anna@example.com>')
    expect(body().value).toMatch(/wrote:\n> Text of Re: Lunch on Friday\?$/)
  })

  it('replies to all with A, leaving me out', async () => {
    const server = inbox()
    server.bodies.set('<numbers@test>', { to: [self, { name: 'Carla Gomez', address: 'carla@example.com' }], cc: [{ name: 'David Lee', address: 'david@example.com' }] })
    await start(server)
    press('a')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    expect(recipientsIn('To')).toBe('Ben Okafor <ben@example.com>')
    expect(recipientsIn('Cc')).toBe('Carla Gomez <carla@example.com>, David Lee <david@example.com>')
  })

  it('forwards with F', async () => {
    const server = await start()
    press('f')
    await waitFor(() => expect(field('Subject')).toHaveValue('Fwd: Quarterly numbers'))
    expect(recipientsIn('To')).toBe('')
    // The mail passed on shows below what is written, as a card, and not in the text to edit.
    expect(body().value).not.toContain('Forwarded message')
    expect(document.querySelector('.composer-forwarded iframe')?.getAttribute('srcdoc')).toMatch(/class="dispatch-forwarded-from"[^>]*>Ben Okafor</)
    expect(server.requests('GET attachments')).toHaveLength(0)
  })

  it('forwards the attachments, and saves them to Drafts with the rest', async () => {
    const server = inbox()
    server.bodies.set('<numbers@test>', { attachments: files })
    await start(server)
    press('f')
    await waitFor(() => expect(chipNames()).toEqual(['q3.pdf', 'notes.txt']))
    const numbers = itemsOf(server, 'Quarterly numbers')[0]
    expect(server.requests('GET attachments')[0].params.toString()).toBe(`account=a1&folder=INBOX&uid=${numbers.uid}`)
    fireEvent.change(field('To')!, { target: { value: 'carla@example.com' } })
    fireEvent.keyDown(body(), { key: 'Escape' })
    await toasted('Saved to Drafts')
    // The last save, as it closed: on a slow machine the files can come after an earlier one, made as To changed.
    expect(server.requests('POST drafts').at(-1)!.body.attachments).toEqual([
      { filename: 'q3.pdf', contentType: 'application/pdf', size: 12, content: btoa('Content of q3.pdf') },
      { filename: 'notes.txt', contentType: 'text/plain', size: 18, content: btoa('Content of notes.txt') },
    ])
  })

  it('forwards without the attachments when they cannot be had, and says so', async () => {
    const server = inbox()
    server.bodies.set('<numbers@test>', { attachments: files })
    server.on('GET attachments', () => {
      throw new Refusal('This message is gone; it may have been moved.')
    })
    await start(server)
    press('f')
    await waitFor(() => expect(field('Subject')).toHaveValue('Fwd: Quarterly numbers'))
    expect(await screen.findByText('The attachments could not be added: This message is gone; it may have been moved.')).toBeInTheDocument()
    expect(chips()).toHaveLength(0)
  })

  // ProseMirror takes every Enter and Esc keydown as handled by its keyCode, which a real keyboard sends and fireEvent does not.
  it('closes a reply begun on an open mail with Escape typed in its text, back to the mail', async () => {
    await start()
    press('o')
    await screen.findByText('Text of Quarterly numbers')
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    expect(body()).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape', keyCode: 27 })
    await waitFor(() => expect(screen.queryByPlaceholderText(/Write your message/)).toBeNull())
    expect(reading()).toBeInTheDocument()
  })

  it('sends a reply with ⌘↵ typed in its text', async () => {
    const server = inbox()
    await start(server)
    press('o')
    await screen.findByText('Text of Quarterly numbers')
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    fireEvent.keyDown(document.activeElement!, { key: 'Enter', keyCode: 13, metaKey: true })
    await waitFor(() => expect(screen.queryByPlaceholderText(/Write your message/)).toBeNull())
  })

  it('has the caret in a reply as soon as it shows, so that no key typed then is lost', async () => {
    await start()
    press('o')
    await screen.findByText('Text of Quarterly numbers')
    const focused = focusedAsShown(() => screen.queryByPlaceholderText(/Write your message/))
    press('r')
    expect(await focused).toBe(true)
  })

  it('leaves the attachments out of a reply', async () => {
    const server = inbox()
    server.bodies.set('<numbers@test>', { attachments: files })
    await start(server)
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    expect(chips()).toHaveLength(0)
    expect(server.requests('GET attachments')).toHaveLength(0)
  })

  it('replies to the newest message of the open conversation, found in Sent too', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Sent', subject: 'Re: Lunch on Friday?', messageId: '<lunch-4@test>', parents: ['<lunch-3@test>'], from: self, to: [anna], seen: true, date: day(15) }))
    server.bodies.set('<lunch-4@test>', { text: 'See you at noon.' })
    await start(server)
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelectorAll('.conversation .reader-message')).toHaveLength(4))
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Lunch on Friday?'))
    expect(body().value).toMatch(/wrote:\n> See you at noon\.$/)
    // Answering my own message writes again to whom it went to.
    expect(recipientsIn('To')).toBe('Anna Schmidt <anna@example.com>')
  })

  it('replies to the message P went to, rather than the newest', async () => {
    const server = await start()
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelectorAll('.conversation .reader-message')).toHaveLength(3))
    press('p')
    press('p')
    expect(screen.getByRole('button', { name: /^Reply to Anna Schmidt/ })).toBeInTheDocument()
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Lunch on Friday?'))
    const lunch1 = server.mail.find((m) => m.messageId === '<lunch-1@test>')!
    expect(server.requests('GET message').at(-1)!.params.get('uid')).toBe(String(lunch1.uid))
    expect(body().value).toMatch(/wrote:\n> Text of Lunch on Friday\?$/)
  })

  it('answers or passes on one message of a conversation by its own buttons', async () => {
    await start()
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelectorAll('.conversation .reader-message')).toHaveLength(3))
    press('o')
    const first = document.querySelectorAll<HTMLElement>('section.reader-message')[0]
    fireEvent.click(within(first).getByRole('button', { name: 'Forward this message' }))
    await waitFor(() => expect(field('Subject')).toHaveValue('Fwd: Lunch on Friday?'))
    expect(document.querySelector('.composer-forwarded iframe')?.getAttribute('srcdoc')).toMatch(/Text of Lunch on Friday\?/)
  })

  it('quotes the images the reader shows, and leaves the others off', async () => {
    // Someone outside the user's organisation, whose images don't show unless allowed.
    const outsider = { name: 'Ben Okafor', address: 'ben@northwind.example' }
    const quoted = async (imagesFrom: string[], show = false) => {
      const server = inbox()
      server.mail.find((m) => m.messageId === '<numbers@test>')!.from = outsider
      server.settings = { imagesFrom }
      server.bodies.set('<numbers@test>', { html: '<p>The chart:</p><img src="https://charts.example.com/q3.png">' })
      await start(server)
      press('Enter')
      if (show) fireEvent.click(await screen.findByRole('button', { name: 'Show' }))
      await waitFor(() => expect(document.querySelector('.mail-frame iframe')?.getAttribute('srcdoc')).toContain('The chart:'))
      press('r')
      fireEvent.click(await screen.findByRole('button', { name: 'Quoted message' }))
      const frame = document.querySelector('.quoted iframe')!.getAttribute('srcdoc')!
      document.body.innerHTML = ''
      return frame
    }
    expect(await quoted([])).toMatch(/data-blocked-src="https:\/\/charts\.example\.com\/q3\.png"/)
    expect(await quoted([outsider.address])).toMatch(/<img src="https:\/\/charts\.example\.com\/q3\.png"/)
    expect(await quoted([], true)).toMatch(/<img src="https:\/\/charts\.example\.com\/q3\.png"/)
  })

  it('quotes only the text chosen in a message', async () => {
    const server = inbox()
    server.bodies.set('<lunch-3@test>', { text: 'Friday suits me.\nShall we say noon?\nI could book the place.' })
    await start(server)
    press('j')
    press('Enter')
    const text = (await screen.findByText(/Shall we say noon\?/)).firstChild as Text
    const from = text.data.indexOf('Shall')
    const range = document.createRange()
    range.setStart(text, from)
    range.setEnd(text, from + 'Shall we say noon?'.length)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Lunch on Friday?'))
    expect(body().value).toMatch(/wrote:\n> Shall we say noon\?$/)
  })

  it('forwards the whole conversation with ⇧F, with every message and its files', async () => {
    const server = inbox()
    server.bodies.set('<lunch-1@test>', { attachments: [files[0]] })
    server.bodies.set('<lunch-3@test>', { attachments: [files[1]] })
    await start(server)
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelectorAll('.conversation .reader-message')).toHaveLength(3))
    press('F', { shiftKey: true })
    await waitFor(() => expect(field('Subject')).toHaveValue('Fwd: Re: Lunch on Friday?'))
    const text = body().value
    expect(text).toContain('---------- Forwarded conversation ----------')
    const order = ['Text of Lunch on Friday?', 'Text of Re: Lunch on Friday?'].map((t) => text.indexOf(t))
    expect(order.every((i) => i > 0)).toBe(true)
    expect(text.match(/^From: /gm)).toHaveLength(3)
    await waitFor(() => expect(chipNames()).toEqual(['q3.pdf', 'notes.txt']))
  })

  it('carries on with a draft from Drafts', async () => {
    const server = inbox()
    const draft = mail({ folder: 'Drafts', subject: 'Packing list', from: self, to: [{ name: 'Carla Gomez', address: 'carla@example.com' }], draft: true, seen: true })
    server.mail.push(draft)
    await start(server)
    go('d')
    await waitFor(() => expect(subjects()).toEqual(['Packing list']))
    expect(rows()[0]).toHaveTextContent('Draft')
    press('Enter')
    await waitFor(() => expect(field('Subject')).toHaveValue('Packing list'))
    expect(server.requests('GET draft')[0].params.toString()).toBe(`account=a1&folder=Drafts&uid=${draft.uid}`)
    expect(recipientsIn('To')).toBe('Carla Gomez <carla@example.com>')
    expect(reading()).toBeNull()
  })

  it('carries on with a draft found outside Drafts', async () => {
    const server = inbox()
    server.mail.push(mail({ subject: 'Half written', from: self, draft: true, seen: true, date: day(20) }))
    await start(server)
    expect(header().getByRole('button', { name: 'Done' })).toBeDisabled()
    press('Enter')
    await waitFor(() => expect(field('Subject')).toHaveValue('Half written'))
    expect(server.requests('GET draft')[0].params.get('folder')).toBe('INBOX')
  })

  it('marks a conversation with a draft among its messages, as Gmail’s All Mail has it, once', async () => {
    const server = inbox()
    server.mail.push(mail({ subject: 'Re: Lunch on Friday?', parents: ['<lunch-1@test>', '<lunch-2@test>'], from: self, to: [anna], draft: true, seen: true, date: day(12, 12) }))
    await start(server)
    await waitFor(() => expect(lunchRow().querySelector('.sender .draft-tag')).toHaveTextContent('Draft'))
    expect(lunchRow().querySelectorAll('.draft-tag')).toHaveLength(1)
  })

  /** The inbox, with the user's answer to the lunch conversation's message `id`. */
  function answering(id: string) {
    const server = inbox()
    server.mail = server.mail.map((m) => (m.messageId === id ? { ...m, answered: true } : m))
    return server
  }

  it('marks a conversation whose newest message from someone else the user has answered with an arrow', async () => {
    await start(answering('<lunch-3@test>'))
    await waitFor(() => expect(lunchRow().querySelector('.sender .answered')).toHaveAccessibleName('Answered'))
    expect(rows().filter((r) => r.querySelector('.answered'))).toHaveLength(1)
  })

  it('leaves the arrow off once someone has written again since the answer', async () => {
    await start(answering('<lunch-1@test>'))
    await waitFor(() => expect(lunchRow()).toBeDefined())
    expect(lunchRow().querySelector('.answered')).toBeNull()
  })

  /** The inbox, with a reply to the lunch conversation begun in Drafts. */
  function withReply() {
    const server = inbox()
    const reply = mail({ folder: 'Drafts', subject: 'Re: Lunch on Friday?', parents: ['<lunch-1@test>', '<lunch-3@test>'], from: self, to: [anna], draft: true, seen: true, date: day(15) })
    server.mail.push(reply)
    return { server, reply }
  }
  const lunchRow = () => rows().find((r) => r.textContent?.includes('Lunch on Friday?'))!

  it('marks the conversation a draft answers with Draft after who is in it, and deletes the draft from the conversation for good', async () => {
    const { server, reply } = withReply()
    await start(server)
    await waitFor(() => expect(lunchRow().querySelector('.sender .draft-tag')).toHaveTextContent('Draft'))
    expect(rows().filter((r) => r.querySelector('.draft-tag'))).toHaveLength(1)
    await openLunch()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete draft' }))
    expect(server.requests('POST drafts/delete')[0].body).toEqual({ items: [expect.objectContaining({ accountId: 'a1', folder: 'Drafts', uid: reply.uid })] })
    expect(server.requests('POST move')).toHaveLength(0)
    await toasted('Draft deleted')
    await waitFor(() => expect(document.querySelectorAll('.conversation .reader-message.is-draft')).toHaveLength(0))
    press('u')
    await waitFor(() => expect(lunchRow().querySelector('.draft-tag')).toBeNull())
    // Undo saves it to Drafts again, and the mark comes back.
    press('z')
    await toasted('Draft back in Drafts')
    expect(server.requests('POST drafts/undelete')[0].body).toEqual({ undo: expect.any(String) })
    await waitFor(() => expect(lunchRow().querySelector('.draft-tag')).toHaveTextContent('Draft'))
  })

  it('takes the mark and the count of a deleted draft away at once, while its server is still deleting it', async () => {
    const { server } = withReply()
    // Gmail takes seconds to answer: the draft is fetched for Undo, moved to Trash and deleted from there.
    let answer = () => {}
    server.on('POST drafts/delete', ({ body }) => new Promise((resolve) => (answer = () => resolve({ undo: body.items.length ? 'u1' : null }))))
    await start(server)
    await waitFor(() => expect(lunchRow().querySelector('.sender .draft-tag')).toHaveTextContent('Draft'))
    expect(folderItems('me@example.com').map((item) => item.textContent)).toContain('Drafts1')
    await openLunch()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete draft' }))
    await toasted('Draft deleted')
    await waitFor(() => expect(folderItems('me@example.com').map((item) => item.textContent)).toContain('Drafts'))
    press('u')
    await waitFor(() => expect(lunchRow().querySelector('.draft-tag')).toBeNull())
    answer()
  })

  /** The open conversation's messages, as [folder, state] from their IDs and outlines. */
  const shown = () =>
    [...document.querySelectorAll('.conversation .reader-message')].map((m) => [
      m.getAttribute('data-id')!.split(':')[1],
      m.classList.contains('is-sending') ? 'sending' : m.classList.contains('is-draft') ? 'draft' : 'message',
    ])

  it('shows a draft sent from the conversation as sending while Undo can call it back, then as the message sent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = withReply()
    await start(server)
    await openLunch()
    fireEvent.click(await screen.findByRole('button', { name: 'Send' }))
    await waitFor(() => expect(document.querySelector('.reader-message.is-sending .draft-tag')).toHaveTextContent('Sending…'))
    expect(document.querySelector('.draft-actions')).toBeNull()
    // Undone, it is a draft again, with its buttons.
    press('z')
    await waitFor(() => expect(document.querySelector('.reader-message.is-sending')).toBeNull())
    press('Escape')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(await screen.findByRole('button', { name: 'Send' }))
    await waitFor(() => expect(document.querySelector('.reader-message.is-sending')).not.toBeNull())
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await toasted('Sent')
    await waitFor(() => expect(shown()).toEqual([['INBOX', 'message'], ['Sent', 'message'], ['INBOX', 'message'], ['Sent', 'message']]))
  })

  it('shows a draft sent from the composer as sending, then as the message sent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = withReply()
    await start(server)
    await openLunch()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit draft' }))
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Lunch on Friday?'))
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await toasted('Sending…')
    await waitFor(() => expect(shown().at(-1)).toEqual(['Drafts', 'sending']))
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await toasted('Sent')
    await waitFor(() => expect(shown().at(-1)).toEqual(['Sent', 'message']))
    expect(shown().filter(([, state]) => state !== 'message')).toEqual([])
  })

  it('shows a reply sent before it was saved as sending at once, then as the message sent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await start()
    await openLunch()
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Lunch on Friday?'))
    fireEvent.change(body(), { target: { value: 'See **you** there' } })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await toasted('Sending…')
    await waitFor(() => expect(shown().at(-1)).toEqual(['', 'sending']))
    await waitFor(() => expect(document.querySelector('.reader-message.is-sending iframe')?.getAttribute('srcdoc')).toContain('See <strong>you</strong> there'))
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await toasted('Sent')
    await waitFor(() => expect(shown().at(-1)).toEqual(['Sent', 'message']))
    expect(shown().filter(([folder]) => !folder)).toEqual([])
  })

  it('shows a reply that formats nothing as plain text while it sends, as its copy in Sent will be', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await start()
    await openLunch()
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Lunch on Friday?'))
    fireEvent.change(body(), { target: { value: 'See you there' } })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await toasted('Sending…')
    await waitFor(() => expect(document.querySelector('.reader-message.is-sending .plain')).toHaveTextContent('See you there'))
    expect(document.querySelector('.reader-message.is-sending iframe')).toBeNull()
  })

  it('carries on with the reply begun when R answers its conversation, rather than starting another', async () => {
    const { server, reply } = withReply()
    await start(server)
    await openLunch()
    await screen.findByRole('button', { name: 'Delete draft' })
    press('r')
    await waitFor(() => expect(server.requests('GET draft')).toHaveLength(1))
    expect(server.requests('GET draft')[0].params.toString()).toBe(`account=a1&folder=Drafts&uid=${reply.uid}`)
  })

  it('starts a reply to all with A, though a reply to one person is begun', async () => {
    const { server } = withReply()
    server.bodies.set('<lunch-3@test>', { to: [self, { name: 'Carla Gomez', address: 'carla@example.com' }] })
    await start(server)
    await openLunch()
    await screen.findByRole('button', { name: 'Delete draft' })
    press('a')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Lunch on Friday?'))
    expect(recipientsIn('Cc')).toBe('Carla Gomez <carla@example.com>')
    expect(body().value).toContain('wrote:')
  })

  it('carries on with the reply begun to everyone when A answers its conversation', async () => {
    const { server, reply } = withReply()
    server.bodies.set('<lunch-3@test>', { to: [self, { name: 'Carla Gomez', address: 'carla@example.com' }] })
    server.drafts.set(reply.messageId ?? '', { accountId: 'a1', to: 'Anna Schmidt <anna@example.com>', cc: 'Carla Gomez <carla@example.com>', bcc: '', subject: 'Re: Lunch on Friday?', text: 'Sure', attachments: [] })
    await start(server)
    await openLunch()
    await screen.findByRole('button', { name: 'Delete draft' })
    press('a')
    await waitFor(() => expect(body()).toHaveValue('Sure'))
  })

  it('starts a reply to the older message P went to, though a reply to the newest is begun, whose References name it too', async () => {
    const { server } = withReply()
    await start(server)
    await openLunch()
    await screen.findByRole('button', { name: 'Delete draft' })
    for (let i = 0; i < 5; i++) press('p')
    await screen.findByRole('button', { name: /^Reply to Anna Schmidt/ })
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Lunch on Friday?'))
    expect(server.requests('GET draft')).toHaveLength(0)
    expect(body().value).toMatch(/wrote:\n> Text of Lunch on Friday\?$/)
  })

  it('deletes drafts in Drafts for good, not to Trash, and Z saves them there again', async () => {
    const { server } = withReply()
    await start(server)
    go('d')
    await waitFor(() => expect(subjects()).toEqual(['Re: Lunch on Friday?']))
    press('#')
    await toasted('Draft deleted')
    expect(server.requests('POST move')).toHaveLength(0)
    expect(server.mail.filter((m) => m.folder === 'Drafts' || m.folder === 'Trash')).toHaveLength(0)
    press('z')
    await toasted('Draft back in Drafts')
    await waitFor(() => expect(subjects()).toEqual(['Re: Lunch on Friday?']))
  })

  it('marks no draft done, which would lose it from sight', async () => {
    const { server } = withReply()
    await start(server)
    go('d')
    await waitFor(() => expect(subjects()).toEqual(['Re: Lunch on Friday?']))
    // Done shows greyed out over Drafts and on a draft's row, and not at all in its menu.
    expect(header().getByRole('button', { name: 'Done' })).toBeDisabled()
    expect(within(rows()[0]).getByRole('button', { name: /^Done/ })).toBeDisabled()
    fireEvent.contextMenu(rows()[0])
    expect(screen.queryByRole('menuitem', { name: /^Done/ })).toBeNull()
    expect(screen.getByRole('menuitem', { name: /^Delete/ })).toBeInTheDocument()
    press('Escape')
    press('e')
    await toasted('Drafts aren’t marked done: send them or delete them.')
    expect(server.requests('POST move')).toHaveLength(0)
    expect(subjects()).toEqual(['Re: Lunch on Friday?'])
  })

  it.each([
    ['Sent', 't', 'Sent', 'Mail in Sent, All Mail, Spam or Trash isn’t marked done.'],
    ['Done', 'e', 'Archive', 'That’s done already.'],
    ['Spam', '!', 'Junk', 'Mail in Sent, All Mail, Spam or Trash isn’t marked done.'],
    ['Trash', '#', 'Trash', 'Mail in Sent, All Mail, Spam or Trash isn’t marked done.'],
    ['All Mail', 'a', 'All Mail', 'Mail in Sent, All Mail, Spam or Trash isn’t marked done.'],
  ])('marks nothing in %s done', async (name, key, folder, said) => {
    const server = inbox()
    if (folder === 'All Mail') server.folders.a1 = [...FOLDERS, { path: 'All Mail', name: 'All Mail', role: 'all' }]
    server.mail.push(mail({ folder, subject: 'Old thing', from: shop, seen: true, date: day(9) }))
    await start(server)
    go(key)
    await waitFor(() => expect(title()).toBe(name))
    await waitFor(() => expect(subjects()).toContain('Old thing'))
    // Done shows greyed out there, over the list and on a row, and not at all in its menu.
    expect(header().getByRole('button', { name: 'Done' })).toBeDisabled()
    expect(within(rows()[0]).getByRole('button', { name: /^Done/ })).toBeDisabled()
    fireEvent.contextMenu(rows()[0])
    expect(screen.queryByRole('menuitem', { name: /^Done/ })).toBeNull()
    press('Escape')
    press('e')
    await toasted(said)
    expect(server.requests('POST move')).toHaveLength(0)
  })

  it('says a conversation a search finds in Done is done already', async () => {
    const server = inbox()
    const done = mail({ folder: 'Archive', subject: 'Old thing', from: shop, seen: true, date: day(9) })
    server.mail.push(done)
    await start(server)
    // As the server searches every folder but Spam and Trash, it finds it in Done.
    server.on('GET messages', () => ({ messages: [done], cursor: null, errors: [] }))
    press('/')
    await userEvent.type(searchField()!, 'Old thing{Enter}')
    await waitFor(() => expect(subjects()).toEqual(['Old thing']))
    searchField()!.blur()
    press('e')
    await toasted('That’s done already.')
    expect(server.requests('POST move')).toHaveLength(0)
  })

  /** Opens the conversation about lunch, the second in the list. */
  async function openLunch() {
    press('j')
    press('Enter')
    await screen.findByText('Text of Re: Lunch on Friday?')
  }

  it('saves the draft as the composer closes and says so', async () => {
    const server = await start()
    press('c')
    await userEvent.type(field('Subject')!, 'Hello')
    fireEvent.keyDown(body(), { key: 'Escape' })
    await toasted('Saved to Drafts')
    expect(server.requests('POST drafts')[0].body).toMatchObject({ accountId: 'a1', subject: 'Hello' })
    expect(screen.queryByText('Hello')).toBeNull()
  })
})

describe('sending', () => {
  async function replyAndSend() {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start()
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await toasted('Sending…')
    return server
  }

  it('sends five seconds after ⌘↵', async () => {
    const server = await replyAndSend()
    expect(screen.queryByText('Re: Quarterly numbers')).toBeNull()
    expect(within(toast()).getByRole('button', { name: /Undo/ })).toBeInTheDocument()
    expect(server.requests('POST send')).toHaveLength(0)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')).toHaveLength(1)
    expect(server.requests('POST send')[0].body).toMatchObject({ accountId: 'a1', to: 'Ben Okafor <ben@example.com>', subject: 'Re: Quarterly numbers', inReplyTo: '<numbers@test>' })
    await toasted('Sent')
  })

  it('hands the message to the server at once, which holds it for Undo, so that it goes though Dispatch quits meanwhile', async () => {
    const server = await replyAndSend()
    await waitFor(() => expect(server.handed).toHaveLength(1))
    const { id, after } = server.handed[0].body as { id: string; after: number }
    expect(after).toBeGreaterThan(4000)
    expect(after).toBeLessThanOrEqual(5000)
    // Z takes it back from the server.
    press('z')
    await toasted('Sending undone')
    expect(server.requests('POST unschedule').map((c) => c.body)).toEqual([{ id }])
    await act(() => vi.advanceTimersByTimeAsync(6000))
    expect(server.requests('POST send')).toHaveLength(0)
  })

  it('keeps a message sent before it was saved and taken back with Z in Drafts, closed as it came back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start()
    press('c')
    fireEvent.change(field('To')!, { target: { value: 'anna@example.com' } })
    fireEvent.change(field('Subject')!, { target: { value: 'Keep my undone message' } })
    fireEvent.change(body(), { target: { value: 'This text should stay in Drafts.' } })
    // Sent within the two seconds before it would have been saved.
    fireEvent.keyDown(body(), { key: 'Enter', keyCode: 13, metaKey: true })
    await waitFor(() => expect(server.handed).toHaveLength(1))
    expect(server.requests('POST drafts')).toHaveLength(0)
    press('z')
    await waitFor(() => expect(field('Subject')).toHaveValue('Keep my undone message'))
    fireEvent.keyDown(body(), { key: 'Escape', keyCode: 27 })
    await waitFor(() => expect(document.querySelector('.composer')).toBeNull())
    await waitFor(() => expect(server.requests('POST drafts').map((r) => r.body.subject)).toEqual(['Keep my undone message']))
  })

  it('says so when Z comes too late, as the server has sent the message', async () => {
    const server = await replyAndSend()
    await waitFor(() => expect(server.handed).toHaveLength(1))
    server.on('POST unschedule', () => {
      throw new Refusal('That message has been sent already.', 404)
    })
    press('z')
    await toasted('That message has been sent already.')
    expect(field('Subject')).toBeUndefined()
  })

  it('marks the conversation answered once the reply has gone', async () => {
    await replyAndSend()
    const numbers = () => rows().find((r) => r.textContent?.includes('Quarterly numbers'))!
    expect(numbers().querySelector('.answered')).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await toasted('Sent')
    expect(numbers().querySelector('.sender .answered')).toHaveAccessibleName('Answered')
  })

  it('answers from the address the message was sent to, with its signature', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = new FakeServer({
      accounts: [me],
      mail: [mail({ subject: 'Order 42', messageId: '<order@test>', from: ben, to: [{ name: 'Help', address: 'help@example.com' }], date: day(14) })],
    })
    server.sendAs = { a1: [{ name: 'Me for Support', email: 'help@example.com', source: 'google' }] }
    server.settings = { signatures: { a1: 'Me', 'a1 help@example.com': 'Support' } }
    await start(server)
    await waitFor(() => expect(server.requests('GET identities')).toHaveLength(1))
    press('r')
    await waitFor(() => expect(field('From')).toHaveValue('a1 help@example.com'))
    expect(body().value).toMatch(/^\n\n-- \nSupport\n/)
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')[0].body).toMatchObject({ accountId: 'a1', from: 'help@example.com', to: 'Ben Okafor <ben@example.com>' })
  })

  it('sends a reply and marks its conversation done with ⌥⌘↵, which Z takes back together', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start()
    const numbers = itemsOf(server, 'Quarterly numbers')[0]
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true, altKey: true })
    await toasted('Sending…')
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    expect(server.requests('POST move')[0].body).toMatchObject({ to: 'archive', items: [{ uid: numbers.uid }] })
    expect(subjects()).not.toContain('Quarterly numbers')
    press('z')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    await waitFor(() => expect(server.requests('POST restore')).toHaveLength(1))
    await act(() => vi.advanceTimersByTimeAsync(6000))
    expect(server.requests('POST send')).toHaveLength(0)
  })

  it('sends and marks done by the composer’s button, the message going after Undo’s seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start()
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    fireEvent.click(screen.getByRole('button', { name: 'Send and mark done' }))
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')[0].body).toMatchObject({ subject: 'Re: Quarterly numbers', inReplyTo: '<numbers@test>' })
  })

  it('offers no Send and mark done for a new message', async () => {
    await start()
    press('c')
    await screen.findByText('New message')
    expect(screen.queryByRole('button', { name: 'Send and mark done' })).toBeNull()
  })

  it('takes the message back to the composer with Z before it goes', async () => {
    const server = await replyAndSend()
    press('z')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    await toasted('Sending undone')
    await act(() => vi.advanceTimersByTimeAsync(6000))
    expect(server.requests('POST send')).toHaveLength(0)
  })

  it('opens the composer again with the error when sending fails', async () => {
    const server = await replyAndSend()
    server.on('POST send', () => {
      throw new Refusal('Mailbox full')
    })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await waitFor(() => expect(screen.getByText('Mailbox full')).toBeInTheDocument())
    expect(field('Subject')).toHaveValue('Re: Quarterly numbers')
  })

  it('keeps a message that failed while another is being written, rather than putting it in its place', async () => {
    const server = await replyAndSend()
    server.on('POST send', () => {
      throw new Refusal('Mailbox full')
    })
    press('c')
    await waitFor(() => expect(field('Subject')).toHaveValue(''))
    fireEvent.change(field('Subject')!, { target: { value: 'Something else' } })
    fireEvent.change(body(), { target: { value: 'Half a thought' } })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await toasted('“Re: Quarterly numbers” was not sent (Mailbox full), and goes to Drafts.')
    expect(field('Subject')).toHaveValue('Something else')
    expect((body() as RichText).value).toContain('Half a thought')
    expect([...server.kept.values()]).toContainEqual({ draft: expect.objectContaining({ subject: 'Re: Quarterly numbers' }), open: false })
  })

  it('opens a message that failed while another is being written in a window of its own, where there are some', async () => {
    const server = inbox()
    server.desktop.windows = true
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await start(server)
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await toasted('Sending…')
    server.on('POST send', () => {
      throw new Refusal('Mailbox full')
    })
    press('c')
    await waitFor(() => expect(field('Subject')).toHaveValue(''))
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(1))
    expect(server.requests('POST windows')[0].body).toMatchObject({ draft: { subject: 'Re: Quarterly numbers' }, error: 'Mailbox full' })
    expect(field('Subject')).toHaveValue('')
  })

  it('sends a forward with the attachments left on it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = inbox()
    server.bodies.set('<numbers@test>', { attachments: files })
    await start(server)
    press('f')
    // The forward opens with the attachments still arriving, without a button to take one off until they are in.
    await waitFor(() => expect(chips().filter((c) => !arriving(c))).toHaveLength(2))
    fireEvent.click(within(chips()[1]).getByRole('button'))
    fireEvent.change(field('To')!, { target: { value: 'carla@example.com' } })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await toasted('Sending…')
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')[0].body).toMatchObject({
      to: 'carla@example.com',
      subject: 'Fwd: Quarterly numbers',
      forwarding: '<numbers@test>',
      attachments: [{ filename: 'q3.pdf', contentType: 'application/pdf', size: 12, content: btoa('Content of q3.pdf') }],
    })
    // And the conversation is marked forwarded, not answered.
    await toasted('Sent')
    const numbers = rows().find((r) => r.textContent?.includes('Quarterly numbers'))!
    expect(numbers.querySelector('.sender .answered')).toHaveAccessibleName('Forwarded')
    expect(numbers.querySelectorAll('.answered')).toHaveLength(1)
  })

  it('opens a forward before its attachments are in, and sends it once they are', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = inbox()
    server.bodies.set('<numbers@test>', { attachments: files })
    const contents = files.map(({ filename, contentType, size }) => ({ filename, contentType, size, content: btoa(`Content of ${filename}`) }))
    let arrive = () => {}
    server.on('GET attachments', () => new Promise((resolve) => (arrive = () => resolve(contents))))
    await start(server)
    press('f')
    await waitFor(() => expect(field('Subject')).toHaveValue('Fwd: Quarterly numbers'))
    expect(chips().map((c) => [c.querySelector('.file-card-name')?.textContent, arriving(c)])).toEqual([
      ['q3.pdf', true],
      ['notes.txt', true],
    ])
    fireEvent.change(field('To')!, { target: { value: 'carla@example.com' } })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    expect(await screen.findByText('Waiting for the attachments…')).toBeInTheDocument()
    expect(server.requests('POST drafts')).toHaveLength(0)

    await act(async () => arrive())
    await toasted('Sending…')
    expect(server.requests('POST drafts')).toHaveLength(0)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')[0].body).toMatchObject({ to: 'carla@example.com', attachments: contents })
  })

  it('sends later, and Z takes it off the schedule into the composer', async () => {
    const server = await start()
    press('c')
    fireEvent.change(field('To')!, { target: { value: 'ben@example.com' } })
    fireEvent.change(field('Subject')!, { target: { value: 'Plans' } })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true, shiftKey: true })
    await userEvent.type(screen.getByPlaceholderText(/^Send later…/), 'tomorrow 9am{Enter}')
    const at = parse('tomorrow 9am')!
    await waitFor(() => expect(server.requests('POST schedule')).toHaveLength(1))
    // Scheduling saves nothing to Drafts; a copy saved there while the time was typed goes along, to be let go.
    expect(server.requests('POST schedule')[0].body.draft.saved).toEqual(server.requests('POST drafts').at(-1)?.result)
    expect(server.requests('POST schedule')[0].body).toMatchObject({ draft: { accountId: 'a1', to: 'ben@example.com', subject: 'Plans' }, at: at.toISOString() })
    await toasted(`Scheduled for ${inSentence(at)}`)
    expect(screen.queryByText('Plans')).toBeNull()

    press('z')
    await waitFor(() => expect(field('Subject')).toHaveValue('Plans'))
    expect(server.requests('POST unschedule')[0].body).toEqual({ id: server.requests('POST schedule')[0].result.id })
    await toasted('No longer scheduled')
  })
})

describe('drafts in windows of their own', () => {
  const windowed = () => {
    const server = inbox()
    server.desktop = { quickLook: false, mailApp: null, windows: true }
    server.settings = { signatures: { a1: 'Me' } }
    return server
  }

  it('opens a new message in one with ⇧C, and from the palette', async () => {
    const server = await start(windowed())
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('C', { shiftKey: true })
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(1))
    expect(server.requests('POST windows')[0].body).toEqual({ draft: { accountId: 'a1', to: '', cc: '', bcc: '', subject: '', text: '\n\n-- \nMe', attachments: [] } })
    expect(document.querySelector('.composer')).toBeNull()
    command('Compose in its own window')
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(2))
  })

  it('writes here with ⇧C where there are none, and offers none in the palette', async () => {
    await start()
    press('C', { shiftKey: true })
    await waitFor(() => expect(field('To')).toHaveFocus())
    press('Escape')
    press('k', { metaKey: true })
    typeInPalette('Type a command or folder…', 'own window')
    expect(paletteItems()).toEqual([])
  })

  it('moves the draft being written to one, which leaves the main window free', async () => {
    const server = await start(windowed())
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('c')
    fireEvent.change(field('Subject')!, { target: { value: 'Plans' } })
    fireEvent.click(screen.getByRole('button', { name: 'Open in its own window' }))
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(1))
    expect(server.requests('POST windows')[0].body.draft).toMatchObject({ subject: 'Plans', saved: { accountId: 'a1', folder: 'Drafts' } })
    expect(document.querySelector('.composer')).toBeNull()
    press('c')
    await waitFor(() => expect(field('To')).toHaveFocus())
  })

  it('opens a forward begun before a new message in one, with its files', async () => {
    const server = windowed()
    server.bodies.set('<numbers@test>', { attachments: files })
    const message = server['routes']['GET message']
    let release = () => {}
    const loaded = new Promise<void>((resolve) => (release = resolve))
    server.on('GET message', async (call) => (await loaded, message(call)))
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('f')
    press('c')
    await waitFor(() => expect(field('To')).toHaveFocus())
    release()
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(1))
    expect(server.requests('POST windows')[0].body.draft).toMatchObject({
      subject: 'Fwd: Quarterly numbers',
      attachments: [{ filename: 'q3.pdf' }, { filename: 'notes.txt' }],
    })
  })

  it('moves to one what was typed while it was being saved', async () => {
    const server = await start(windowed())
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    let answer = () => {}
    server.on('POST drafts', () => new Promise((resolve) => (answer = () => resolve({ accountId: 'a1', folder: 'Drafts', uid: 7 }))))
    press('c')
    fireEvent.change(field('Subject')!, { target: { value: 'Plans' } })
    fireEvent.click(screen.getByRole('button', { name: 'Open in its own window' }))
    await waitFor(() => expect(server.requests('POST drafts')).toHaveLength(1))
    fireEvent.change(field('Subject')!, { target: { value: 'Plans for Friday' } })
    answer()
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(1))
    expect(server.requests('POST windows')[0].body.draft).toMatchObject({ subject: 'Plans for Friday', saved: { folder: 'Drafts', uid: 7 }, newer: true })
  })

  it('sends what one sends, with time to undo it, which takes it back to a window of its own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start(windowed())
    press('c')
    fireEvent.change(field('Subject')!, { target: { value: 'Still writing here' } })
    const draft = { accountId: 'a1', to: 'anna@example.com', cc: '', bcc: '', subject: 'From a window', text: 'Hi', attachments: [] }
    emit({ type: 'send', draft })
    await toasted('Sending…')
    expect(field('Subject')).toHaveValue('Still writing here')
    // The composer here keeps the keys, so Undo is the toast's.
    fireEvent.click(within(toast()).getByRole('button', { name: /Undo/ }))
    await toasted('Sending undone')
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(1))
    expect(server.requests('POST windows')[0].body).toEqual({ draft })
    expect(field('Subject')).toHaveValue('Still writing here')
    emit({ type: 'send', draft })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')[0].body).toEqual(draft)
    await toasted('Sent')
  })

  it('takes a message one could not send back to a window of its own, with the error', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start(windowed())
    server.on('POST send', () => {
      throw new Refusal('Mailbox full')
    })
    const draft = { accountId: 'a1', to: 'anna@example.com', cc: '', bcc: '', subject: 'Hi', text: 'Hi', attachments: [] }
    emit({ type: 'send', draft })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(1))
    expect(server.requests('POST windows')[0].body).toEqual({ draft, error: 'Mailbox full' })
  })

  it('sends later what one sends later', async () => {
    const server = await start(windowed())
    const draft = { accountId: 'a1', to: 'anna@example.com', cc: '', bcc: '', subject: 'Hi', text: 'Hi', attachments: [] }
    emit({ type: 'send', draft, at: '2026-10-23T08:00:00.000Z' })
    await waitFor(() => expect(server.requests('POST schedule')).toHaveLength(1))
    expect(server.requests('POST schedule')[0].body).toEqual({ draft, at: '2026-10-23T08:00:00.000Z' })
  })
})

describe('templates', () => {
  const prices = {
    id: 't1',
    name: 'prices',
    accountId: 'a2',
    from: 'sales@work.org',
    to: 'Anna Schmidt <anna@example.com>',
    cc: '',
    bcc: '',
    subject: 'Our prices',
    text: 'Hi {first_name},\n\nhere they are.',
    attachments: [{ filename: 'prices.pdf', contentType: 'application/pdf', size: 4, content: 'JVBE' }],
  }

  it('starts a new message from one in the palette, from its account and address, with its files and the signature', async () => {
    const server = twoAccounts()
    server.sendAs = { a2: [{ name: 'Sales', email: 'sales@work.org', source: 'google' }] }
    server.settings = { signatures: { a1: 'Me', 'a2 sales@work.org': 'Sales team' } }
    server.templates = [prices]
    await start(server)
    await waitFor(() => expect(server.requests('GET templates')[0]?.result).toBeDefined())
    command('New message from ;prices')
    await waitFor(() => expect(field('Subject')).toHaveValue('Our prices'))
    expect(field('From')).toHaveValue('a2 sales@work.org')
    expect(recipientsIn('To')).toBe('Anna Schmidt <anna@example.com>')
    expect(body()).toHaveValue('Hi Anna,\n\nhere they are.\n\n-- \nSales team')
    expect(chipNames()).toEqual(['prices.pdf'])
  })

  it('starts it from the account being looked at when its own is gone', async () => {
    const server = inbox()
    server.templates = [{ ...prices, to: '' }]
    await start(server)
    await waitFor(() => expect(server.requests('GET templates')[0]?.result).toBeDefined())
    command('New message from ;prices')
    await waitFor(() => expect(field('Subject')).toHaveValue('Our prices'))
    expect(body()).toHaveValue('Hi {first_name},\n\nhere they are.')
  })

  it('saves one from the composer, which the palette and ; then offer', async () => {
    const server = await start()
    press('c')
    fireEvent.change(field('Subject')!, { target: { value: 'Welcome' } })
    fireEvent.click(screen.getByRole('button', { name: /Template/ }))
    fireEvent.change(screen.getByLabelText('Template name'), { target: { value: 'welcome' } })
    fireEvent.submit(screen.getByLabelText('Template name').closest('form')!)
    await waitFor(() => expect(server.requests('GET templates')).toHaveLength(2))
    expect(server.templates).toMatchObject([{ name: 'welcome', subject: 'Welcome' }])
    await userEvent.type(body(), ';wel')
    // The list behind the composer has options of its own: the conversations.
    expect(within(document.querySelector<HTMLElement>('.snippets')!).getByRole('option')).toHaveTextContent(/^;welcome\s*Template/)
  })
})

describe('offline', () => {
  /** The inbox, its account offline with a message archived while it was. */
  function offline() {
    const server = inbox()
    server.outbox = { offline: ['a1'], waiting: [{ id: 'w1', accountId: 'a1', at: day(20), what: 'Archive “Autumn sale”' }] }
    return server
  }
  const sign = () => within(sidebar()!).getByRole('button', { name: /^Offline/ })

  it('shows by the account that it can’t be reached', async () => {
    await start(offline())
    await waitFor(() => expect(sign()).toHaveAccessibleName('Offline: Dispatch can’t reach this account’s server. What you do waits until it can.'))
  })

  it('shows by the account that it is catching up, once back with something still waiting', async () => {
    const server = offline()
    server.outbox.offline = []
    await start(server)
    await waitFor(() => expect(within(sidebar()!).getByRole('button', { name: 'Catching up on what you did offline.' })).toBeInTheDocument())
  })

  it('lists what waits from the sign, to call it off, or to try again', async () => {
    const server = await start(offline())
    fireEvent.click(await waitFor(sign))
    expect(paletteItems()).toEqual(['Call off: Archive “Autumn sale”', 'Try again now'])
    fireEvent.click(screen.getByText('Call off: Archive “Autumn sale”'))
    await toasted('Called off')
    expect(server.requests('POST outbox/cancel')[0].body).toEqual({ id: 'w1' })
    await waitFor(() => expect(server.requests('GET outbox')).toHaveLength(2))
  })

  it('offers no calling off a snoozed conversation waking, which comes back once the server can be reached', async () => {
    const server = offline()
    server.outbox.waiting.push({ id: 'w2', accountId: 'a1', at: day(20), what: 'Move “Later” back', wakes: true })
    await start(server)
    fireEvent.click(await waitFor(sign))
    expect(paletteItems()).toEqual(['Call off: Archive “Autumn sale”', 'Try again now'])
  })

  it('tries again, and says which accounts still can’t be reached', async () => {
    const server = await start(offline())
    await waitFor(sign)
    runCommand('Try again now')
    await toasted('me@example.com still can’t be reached.')
    expect(server.requests('POST outbox/retry')).toHaveLength(1)
  })

  it('looks again at what waits when it changes', async () => {
    const server = await start()
    await waitFor(() => expect(server.requests('GET outbox')).toHaveLength(1))
    expect(within(sidebar()!).queryByRole('button', { name: /^Offline/ })).toBeNull()
    server.outbox = { offline: ['a1'], waiting: [] }
    emit({ type: 'outbox' })
    await waitFor(() => expect(sign()).toHaveAccessibleName('Offline: Dispatch can’t reach this account’s server. What you do waits until it can.'))
  })

  it('keeps a message sent offline to send once the server answers, and lists it to edit', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start(offline())
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await toasted('Not sent yet: me@example.com can’t be reached. It goes once it can.')
    await waitFor(() => expect(server.requests('GET scheduled')).toHaveLength(2))
    press('k', { metaKey: true })
    expect(screen.getByText(item('Edit Re: Quarterly numbers to Ben Okafor <ben@example.com>')).closest('.palette-item')).toHaveTextContent('Waiting for me@example.com to send')
  })
})

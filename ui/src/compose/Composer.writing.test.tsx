// Writing in the composer: snippets, templates, find and replace, formatting, Write with AI and booking links.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { recipientsIn } from '../../../test/recipients'
import { account, FakeServer, Refusal } from '../../../test/fake-backend'
import type { Attachment, Draft, Message } from '../api'
import { Composer } from './Composer'
import { replyDraft } from './drafts'
import type { RichText } from './Editor'

const me = account('a1', 'me@example.com', 'Me')

const work = account('a2', 'me@work.org', 'Me at work')

const blank: Draft = { accountId: 'a1', to: '', cc: '', bcc: '', subject: '', text: '', attachments: [] }

function open(draft: Partial<Draft> = {}, props: Partial<ComponentProps<typeof Composer>> = {}, setUp: (server: FakeServer) => void = () => {}) {
  const server = new FakeServer({ accounts: [me, work] }).install()
  setUp(server)
  const handlers = { onSend: vi.fn(), onSendLater: vi.fn(), onClose: vi.fn() }
  render(<Composer draft={{ ...blank, ...draft }} accounts={[me]} signatures={{}} snippets={[]} {...handlers} {...props} />)
  return { server, ...handlers }
}

const field = (name: string) =>
  [...document.querySelectorAll('.composer .field')].find((f) => f.querySelector('span')?.textContent === name)?.querySelector('input, select') as HTMLInputElement | undefined

const body = () => screen.getByPlaceholderText(/Write your message/) as RichText

const type = (element: Element, value: string) => fireEvent.change(element, { target: { value } })

const status = () => document.querySelector('.composer-foot .muted')?.textContent

const offered = () => screen.queryAllByRole('option').map((o) => o.querySelector('strong')!.textContent)

const chosen = () => screen.queryAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')?.querySelector('strong')?.textContent

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('snippets', () => {
  const snippets = [
    { name: 'name', text: 'Hi {first_name}, thanks' },
    { name: 'nap', text: 'Nap time' },
    { name: 'other', text: 'Something else' },
  ]

  it('offers the snippets whose name starts with what follows ;', async () => {
    open({}, { snippets })
    expect(body()).toHaveAttribute('placeholder', 'Write your message… Type ; for a snippet.')
    await userEvent.type(body(), 'Hello ;na')
    expect(offered()).toEqual([';name', ';nap'])
    expect(chosen()).toBe(';name')
    await userEvent.type(body(), 'p')
    expect(offered()).toEqual([';nap'])
  })

  it('offers nothing in the middle of a word', async () => {
    open({}, { snippets })
    await userEvent.type(body(), 'a;na')
    expect(offered()).toEqual([])
  })

  it('chooses with the arrows and puts the snippet in with Enter, the caret after it', async () => {
    const { onSend } = open({}, { snippets })
    await userEvent.type(body(), 'Hello ;na')
    await userEvent.keyboard('{ArrowDown}')
    expect(chosen()).toBe(';nap')
    await userEvent.keyboard('{ArrowDown}')
    expect(chosen()).toBe(';name')
    await userEvent.keyboard('{ArrowUp}')
    expect(chosen()).toBe(';nap')
    await userEvent.keyboard('{Enter}')
    expect(body()).toHaveValue('Hello Nap time')
    expect(body().selectionStart).toBe('Hello Nap time'.length)
    expect(offered()).toEqual([])
    expect(onSend).not.toHaveBeenCalled()
  })

  it('fills in the first name from the name of the first recipient', async () => {
    open({ to: 'Anna Schmidt <anna@example.com>, ben@example.com' }, { snippets })
    await userEvent.click(body())
    await userEvent.keyboard(';name{Tab}')
    expect(body()).toHaveValue('Hi Anna, thanks')
  })

  it('fills in the first name from the address when there is no name', async () => {
    open({ to: 'max.weber@example.com' }, { snippets })
    await userEvent.click(body())
    await userEvent.keyboard(';name{Enter}')
    expect(body()).toHaveValue('Hi Max, thanks')
  })

  it('leaves {first_name} of a snippet for a recipient still to come, and fills it in from To, Cc or Bcc as the message goes', async () => {
    const { onSend } = open({}, { snippets })
    await userEvent.click(body())
    await userEvent.keyboard(';name{Enter}')
    expect(body()).toHaveValue('Hi {first_name}, thanks')
    type(field('Subject')!, 'Hello')
    await userEvent.click(screen.getByRole('button', { name: 'Cc Bcc' }))
    type(field('Bcc')!, 'Lena Berg <lena@example.com>')
    await userEvent.click(body())
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}')
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(onSend.mock.calls[0][0].text).toBe('Hi Lena, thanks')
  })

  it('puts a snippet in with a click', async () => {
    open({}, { snippets })
    await userEvent.type(body(), ';oth')
    fireEvent.mouseDown(screen.getByRole('option'))
    expect(body()).toHaveValue('Something else')
  })

  it('hides the snippets with Escape, and leaves the composer open', async () => {
    const { onClose } = open({}, { snippets })
    await userEvent.type(body(), ';na')
    await userEvent.keyboard('{Escape}')
    expect(offered()).toEqual([])
    expect(onClose).not.toHaveBeenCalled()
  })

  it('offers no snippets when there are none', async () => {
    open()
    await userEvent.type(body(), ';na')
    expect(offered()).toEqual([])
  })
})

describe('templates', () => {
  const pdf: Attachment = { filename: 'prices.pdf', contentType: 'application/pdf', size: 4, content: 'JVBE' }
  const prices = { id: 't1', name: 'prices', to: 'Anna Schmidt <anna@example.com>', cc: 'boss@example.com', bcc: '', subject: 'Our prices', text: 'Hi {first_name},\n\nhere are our prices.', attachments: [pdf] }
  const listed = { ...prices, attachments: [{ filename: 'prices.pdf', contentType: 'application/pdf', size: 4 }] }

  function withTemplate(draft: Partial<Draft> = {}, props: Partial<ComponentProps<typeof Composer>> = {}) {
    const opened = open(draft, { templates: [listed], snippets: [{ name: 'pr', text: 'PR' }], ...props })
    opened.server.templates = [prices]
    return opened
  }

  it('offers them after the snippets, with their subject and files', async () => {
    withTemplate()
    await userEvent.type(body(), ';pr')
    expect(offered()).toEqual([';pr', ';prices'])
    expect(screen.getAllByRole('option')[1]).toHaveTextContent('Template')
    expect(screen.getAllByRole('option')[1]).toHaveTextContent('Our prices · Hi {first_name}, here are our prices.')
  })

  it('puts one in where ; was typed, with its files, recipients and subject, the first name filled in', async () => {
    const { onSend } = withTemplate({ text: '\n\n-- \nMe' })
    await userEvent.click(body())
    await userEvent.keyboard(';pri{Enter}')
    await waitFor(() => expect(body()).toHaveValue('Hi Anna,\n\nhere are our prices.\n\n-- \nMe'))
    expect(recipientsIn('To')).toBe('Anna Schmidt <anna@example.com>')
    expect(recipientsIn('Cc')).toBe('boss@example.com')
    expect(field('Subject')).toHaveValue('Our prices')
    expect(document.querySelector('.composer .files')).toHaveTextContent('prices.pdf')
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}')
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(onSend.mock.calls[0][0].attachments).toEqual([pdf])
  })

  it('puts in what is offered for all that is typed, though ↵ comes before the last letter shows', async () => {
    withTemplate({ to: 'max.weber@example.com' })
    await userEvent.click(body())
    await userEvent.keyboard(';pr')
    expect(offered()).toEqual([';pr', ';prices'])
    // The i and ↵ come at once, as from a quick hand: dispatched as they are rather than through fireEvent, which would
    // show the i first. A real keyboard's ↵ carries keyCode 13.
    body().value = ';pri'
    body().dispatchEvent(new Event('input', { bubbles: true }))
    body().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }))
    await waitFor(() => expect(body()).toHaveValue('Hi Max,\n\nhere are our prices.'))
  })

  it('keeps the recipients and subject already written', async () => {
    withTemplate({ to: 'max.weber@example.com', subject: 'Prices for Max' })
    await userEvent.click(body())
    await userEvent.keyboard(';pri{Enter}')
    await waitFor(() => expect(body()).toHaveValue('Hi Max,\n\nhere are our prices.'))
    expect(recipientsIn('To')).toBe('max.weber@example.com')
    expect(field('Subject')).toHaveValue('Prices for Max')
  })

  it('leaves {first_name} for a recipient still to come, and fills it in as the message goes', async () => {
    const { server, onSend } = withTemplate()
    server.templates = [{ ...prices, to: '' }]
    await userEvent.click(body())
    await userEvent.keyboard(';pri{Enter}')
    await waitFor(() => expect(body()).toHaveValue('Hi {first_name},\n\nhere are our prices.'))
    type(field('To')!, 'lena.berg@example.com')
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}')
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(onSend.mock.calls[0][0].text).toBe('Hi Lena,\n\nhere are our prices.')
  })

  it('says so when the template is gone', async () => {
    const { server } = withTemplate()
    server.templates = []
    await userEvent.click(body())
    await userEvent.keyboard(';pri{Enter}')
    expect(await screen.findByText('That template no longer exists.')).toBeInTheDocument()
  })

  it('saves what is written as a template, without the signature, named as typed', async () => {
    const onSaveTemplate = vi.fn(async () => {})
    open({ to: 'anna@example.com', subject: 'Prices', text: 'Here they are.\n\n-- \nMe', attachments: [pdf], quote: '<p>old</p>' }, { signatures: { a1: 'Me' }, onSaveTemplate })
    await userEvent.click(screen.getByRole('button', { name: /Template/ }))
    expect(screen.getByLabelText('Template name')).toHaveFocus()
    expect(screen.getByRole('button', { name: /Save/ })).toBeDisabled()
    await userEvent.keyboard('price list{Enter}')
    expect(onSaveTemplate).toHaveBeenCalledWith('price list', { accountId: 'a1', to: 'anna@example.com', cc: '', bcc: '', subject: 'Prices', text: 'Here they are.', attachments: [pdf] })
    await waitFor(() => expect(status()).toBe('Saved as the template ;price-list'))
    expect(screen.queryByLabelText('Template name')).toBeNull()
    expect(body()).toHaveFocus()
  })

  it('goes back to writing on Escape, without saving one', async () => {
    const onSaveTemplate = vi.fn(async () => {})
    const { onClose } = open({}, { onSaveTemplate })
    await userEvent.click(screen.getByRole('button', { name: /Template/ }))
    await userEvent.keyboard('x{Escape}')
    expect(screen.queryByLabelText('Template name')).toBeNull()
    expect(onSaveTemplate).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('has no Template button without a way to save one', () => {
    open()
    expect(screen.queryByRole('button', { name: /Template/ })).toBeNull()
  })
})

describe('find and replace', () => {
  const finder = () => screen.getByRole('textbox', { name: 'Find' }) as HTMLInputElement
  const replacer = () => screen.getByRole('textbox', { name: 'Replace with' }) as HTMLInputElement
  const count = () => document.querySelector('.find-bar [aria-live]')?.textContent
  const marked = () => [...document.querySelectorAll('.rich-text .find-mark')].map((m) => (m.hasAttribute('data-current') ? `[${m.textContent}]` : m.textContent))

  it('finds with ⌘F, marking each match and going through them with ↵, ⇧↵ and ⌘G', () => {
    open({ text: 'Lunch on Friday? Friday works, or friday next week.' })
    fireEvent.keyDown(body(), { key: 'f', code: 'KeyF', metaKey: true })
    expect(document.activeElement).toBe(finder())
    type(finder(), 'friday')
    expect(count()).toBe('1 of 3')
    expect(marked()).toEqual(['[Friday]', 'Friday', 'friday'])
    expect([body().selectionStart, body().selectionEnd]).toEqual([9, 15])
    fireEvent.keyDown(finder(), { key: 'Enter' })
    expect(count()).toBe('2 of 3')
    fireEvent.keyDown(finder(), { key: 'g', code: 'KeyG', metaKey: true })
    expect(count()).toBe('3 of 3')
    fireEvent.keyDown(finder(), { key: 'Enter' })
    expect(count()).toBe('1 of 3')
    fireEvent.keyDown(finder(), { key: 'Enter', shiftKey: true })
    expect(count()).toBe('3 of 3')
    fireEvent.click(screen.getByRole('button', { name: 'Match case' }))
    expect(marked()).toEqual(['[friday]'])
    type(finder(), 'Monday')
    expect(count()).toBe('Not found')
  })

  it('looks for what is selected, and Esc goes back to the text with the match selected, the composer still open', () => {
    const { onClose } = open({ text: 'see the plan and the plan' })
    body().focus()
    body().setSelectionRange(8, 12)
    fireEvent.keyDown(body(), { key: 'f', code: 'KeyF', metaKey: true })
    expect(finder().value).toBe('plan')
    expect(count()).toBe('1 of 2')
    fireEvent.keyDown(finder(), { key: 'Enter' })
    fireEvent.keyDown(finder(), { key: 'Escape' })
    expect(screen.queryByRole('search')).toBeNull()
    expect(document.activeElement).toBe(body())
    expect([body().selectionStart, body().selectionEnd]).toEqual([21, 25])
    expect(onClose).not.toHaveBeenCalled()
  })

  it('replaces one at a time with ↵, going on to the next, and all with ⌥↵', () => {
    open({ text: 'Hi Sam, Sam here. Sam' })
    fireEvent.keyDown(body(), { key: 'f', code: 'KeyF', metaKey: true })
    type(finder(), 'sam')
    fireEvent.keyDown(finder(), { key: 'Enter' })
    fireEvent.keyDown(finder(), { key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true })
    expect(document.activeElement).toBe(replacer())
    expect(count()).toBe('2 of 3')
    type(replacer(), 'Kim')
    fireEvent.keyDown(replacer(), { key: 'Enter' })
    expect(body().value).toBe('Hi Sam, Kim here. Sam')
    expect(count()).toBe('2 of 2')
    fireEvent.keyDown(replacer(), { key: 'Enter', altKey: true })
    expect(body().value).toBe('Hi Kim, Kim here. Kim')
    expect(count()).toBe('Replaced 2')
  })

  it('opens replacing from the bar, and still sends with ⌘↵ from it', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Hi', text: 'teh plan' })
    fireEvent.keyDown(body(), { key: 'f', code: 'KeyF', metaKey: true })
    type(finder(), 'teh')
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
    expect(document.activeElement).toBe(replacer())
    type(replacer(), 'the')
    fireEvent.click(screen.getByRole('button', { name: /^Replace all/ }))
    expect(body().value).toBe('the plan')
    fireEvent.keyDown(replacer(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ text: 'the plan' }), expect.any(Promise)))
  })
})

describe('formatting', () => {
  const select = (start: number, end = start) => body().setSelectionRange(start, end)

  it('makes the selection bold with ⌘B and italic with ⌘I, kept as Markdown', () => {
    open({ text: 'Say hello' })
    select(4, 9)
    fireEvent.keyDown(body(), { key: 'b', metaKey: true })
    expect(body().value).toBe('Say **hello**')
    expect(body().querySelector('strong')?.textContent).toBe('hello')
    expect([body().selectionStart, body().selectionEnd]).toEqual([6, 11])
    fireEvent.keyDown(body(), { key: 'i', metaKey: true })
    expect(body().value).toBe('Say ***hello***')
    expect(screen.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Italic' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Italic' }))
    expect(body().value).toBe('Say **hello**')
  })

  it('links with ⌘K, asking for the address, and leaves the command palette to the app', () => {
    const outside = vi.fn()
    window.addEventListener('keydown', outside)
    open({ text: 'the plan' })
    select(0, 8)
    fireEvent.keyDown(body(), { key: 'k', metaKey: true })
    window.removeEventListener('keydown', outside)
    expect(outside).not.toHaveBeenCalled()
    const address = screen.getByRole('textbox', { name: 'Address' })
    expect(address).toHaveFocus()
    type(address, 'example.com/plan')
    fireEvent.submit(address)
    expect(body().value).toBe('[the plan](https://example.com/plan)')
    expect(body().querySelector('a')).toHaveAttribute('href', 'https://example.com/plan')
    // Again on the link, the field has its address; emptied, the words are no longer a link.
    select(2)
    fireEvent.keyDown(body(), { key: 'k', metaKey: true })
    expect(screen.getByRole('textbox', { name: 'Address' })).toHaveValue('https://example.com/plan')
    type(screen.getByRole('textbox', { name: 'Address' }), '')
    fireEvent.submit(screen.getByRole('textbox', { name: 'Address' }))
    expect(body().value).toBe('the plan')
  })

  it('links what is selected to itself with ⌘K where it is an address, and Esc in the field only closes it', () => {
    const { onClose } = open({ text: 'see www.example.com' })
    select(4, 19)
    fireEvent.keyDown(body(), { key: 'k', metaKey: true })
    expect(body().value).toBe('see [www.example.com](https://www.example.com)')
    select(0, 3)
    fireEvent.keyDown(body(), { key: 'k', metaKey: true })
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Address' }), { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Address' })).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('makes lists and quotes with ⌘⇧8, ⌘⇧7 and ⌘⇧9, and carries a list on with Enter', () => {
    open({ text: 'bread' })
    select(5)
    fireEvent.keyDown(body(), { key: '*', code: 'Digit8', metaKey: true, shiftKey: true })
    expect(body().value).toBe('- bread')
    expect(body().querySelector('ul li')?.textContent).toBe('bread')
    fireEvent.keyDown(body(), { key: 'Enter' })
    expect(body().value).toBe('- bread\n- ')
    fireEvent.keyDown(body(), { key: 'Enter' })
    expect(body().value).toBe('- bread\n')
    fireEvent.keyDown(body(), { key: '(', code: 'Digit9', metaKey: true, shiftKey: true })
    expect(body().value).toBe('- bread\n>')
    expect(body().querySelector('blockquote')).toBeInTheDocument()
    select(0)
    fireEvent.keyDown(body(), { key: '&', code: 'Digit7', metaKey: true, shiftKey: true })
    expect(body().value).toBe('1. bread\n>')
  })

  it('shows Markdown in the draft formatted', () => {
    open({ text: '# Plan\n**Bold** and *italic*, ~~gone~~, `code`, a [link](https://example.com)\n- one\n> quoted' })
    expect(body().querySelector('h1')?.textContent).toBe('Plan')
    expect(body().querySelector('strong')?.textContent).toBe('Bold')
    expect(body().querySelector('em')?.textContent).toBe('italic')
    expect(body().querySelector('s')?.textContent).toBe('gone')
    expect(body().querySelector('code')?.textContent).toBe('code')
    expect(body().querySelector('a')).toHaveAttribute('href', 'https://example.com')
    expect(body().querySelector('li')?.textContent).toBe('one')
    expect(body().querySelector('blockquote')?.textContent).toBe('quoted')
    expect(body().textContent).not.toContain('**')
  })

  it('still sends with ⌘↵ from a list', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'List', text: '- bread' })
    select(7)
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0].text).toBe('- bread')
  })

  it('puts a pasted image in the text where the caret is, to be sent by its cid:', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Look', text: 'Look:  Nice?' })
    select(6)
    fireEvent.paste(body(), { clipboardData: { files: [new File(['png'], 'image.png', { type: 'image/png' })], getData: () => '' } })
    await waitFor(() => expect(body().value).toMatch(/^Look: !\[image\.png\]\(cid:[\w-]+@dispatch\) Nice\?$/))
    // An image in the text is not one of the files listed.
    expect(screen.queryByText('image.png')).toBeNull()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    const [image] = onSend.mock.calls[0][0].attachments
    expect(image).toEqual({ filename: 'image.png', contentType: 'image/png', size: 3, content: btoa('png'), cid: expect.stringMatching(/@dispatch$/) })
    expect(body().value).toContain(`(cid:${image.cid})`)
  })

  it('puts images dropped on the text in it, and attaches other files', async () => {
    open({ text: '' })
    fireEvent.drop(body(), {
      dataTransfer: { files: [new File(['png'], 'photo.png', { type: 'image/png' }), new File(['x'], 'notes.pdf', { type: 'application/pdf' })] },
    })
    await waitFor(() => expect(body().value).toMatch(/^!\[photo\.png\]\(cid:/))
    expect(await screen.findByText('notes.pdf')).toBeInTheDocument()
    expect(screen.queryByText('photo.png')).toBeNull()
  })

  const clipboard = (data: Record<string, string>) => ({ clipboardData: { files: [], types: Object.keys(data), getData: (type: string) => data[type] ?? '' } })

  it('pastes Markdown as what it formats, and formatted text as it was', () => {
    open({ text: '' })
    body().focus()
    fireEvent.paste(body(), clipboard({ 'text/plain': '**Agenda**\n- one\n- two' }))
    expect(body().value).toBe('**Agenda**\n- one\n- two')
    expect(body().querySelector('strong')?.textContent).toBe('Agenda')
    body().value = ''
    fireEvent.input(body())
    // From a code editor: Markdown shown as text, which is what was meant.
    fireEvent.paste(body(), clipboard({ 'text/plain': '# Notes\n*soon*', 'text/html': '<div><span># Notes</span></div><div><span>*soon*</span></div>' }))
    expect(body().value).toBe('# Notes\n*soon*')
    body().value = ''
    fireEvent.input(body())
    fireEvent.paste(body(), clipboard({ 'text/plain': 'Hello world', 'text/html': '<p>Hello <b>world</b></p><ul><li>a</li></ul>' }))
    // A paragraph keeps the blank line after it, as it showed.
    expect(body().value).toBe('Hello **world**\n\n- a')
  })

  it('pastes what was copied from the composer with the lines it had', () => {
    open({ text: 'Guten Tag,\n\nVielen Dank.\n\nViele Grüße\nFynn' })
    body().focus()
    body().setSelectionRange(0, body().value.length)
    const copied: Record<string, string> = {}
    fireEvent.copy(body(), { clipboardData: { clearData: () => {}, setData: (type: string, value: string) => (copied[type] = value) } })
    body().setSelectionRange(body().value.length, body().value.length)
    fireEvent.paste(body(), clipboard(copied))
    expect(body().value).toBe('Guten Tag,\n\nVielen Dank.\n\nViele Grüße\nFynnGuten Tag,\n\nVielen Dank.\n\nViele Grüße\nFynn')
  })

  it('pastes text that only happens to have stars in it as it is', () => {
    open({ text: '' })
    body().focus()
    fireEvent.paste(body(), clipboard({ 'text/plain': '2*3*4 = 24' }))
    expect(body().value).toBe('2\\*3\\*4 = 24')
    expect(body().textContent).toBe('2*3*4 = 24')
  })

  it('links what is selected to an address pasted over it', () => {
    open({ text: 'the plan' })
    select(4, 8)
    fireEvent.paste(body(), clipboard({ 'text/plain': 'https://example.com/plan' }))
    expect(body().value).toBe('the [plan](https://example.com/plan)')
  })

  it('puts the name of a shared document in place of its link pasted alone, which ⌘Z takes back', async () => {
    const { server } = open({ text: 'See ' })
    const link = 'https://docs.google.com/document/d/1AbCdEfGhIjK/edit'
    server.on('GET links/name', ({ params }) => ({ name: params.get('url') === link && params.get('account') === 'a1' ? 'Q3 Budget' : null }))
    select(4)
    fireEvent.paste(body(), clipboard({ 'text/plain': link }))
    expect(body().value).toBe(`See ${link}`)
    await waitFor(() => expect(body().value).toBe(`See [Q3 Budget](${link})`))
    expect(body().querySelector('a')).toHaveAttribute('href', link)
    fireEvent.keyDown(body(), { key: 'z', metaKey: true })
    expect(body().value).toBe(`See ${link}`)
  })

  it('shows the formatted original a reply quotes on asking, and can leave it out', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Re: Lunch', text: 'Yes', quote: '<p>Anna wrote:</p><blockquote><b>Lunch?</b></blockquote>' })
    expect(document.querySelector('iframe')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Quoted message/ }))
    expect(document.querySelector('iframe')?.getAttribute('srcdoc')).toContain('<b>Lunch?</b>')
    fireEvent.click(screen.getByRole('button', { name: 'Leave out the quoted message' }))
    expect(screen.queryByRole('button', { name: /Quoted message/ })).toBeNull()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0]).not.toHaveProperty('quote')
  })
})

describe('write with AI', () => {
  /** An answer to POST ai/write that streams the lines pushed to it. */
  function streaming() {
    let push!: (part: { text?: string; error?: string }) => void
    let end!: () => void
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (part) => controller.enqueue(new TextEncoder().encode(`${JSON.stringify(part)}\n`))
        end = () => controller.close()
      },
    })
    return { response: new Response(stream), push, end }
  }
  const bar = () => screen.queryByRole('group', { name: 'Write with AI' })
  const line = () => bar()!.querySelector('input')!
  const press = (element: Element, key: string, modifiers: { metaKey?: boolean; shiftKey?: boolean } = {}) => fireEvent.keyDown(element, { key, ...modifiers })

  it('isn’t there until Settings → AI has it ready', () => {
    open()
    press(body(), 'j', { metaKey: true })
    expect(bar()).toBeNull()
    expect(screen.queryByText('Write with AI')).toBeNull()
    expect(body().getAttribute('placeholder')).toBe('Write your message…')
  })

  it('writes a new message above the signature from a line of instruction, and ⌘Z puts back what was there', async () => {
    const { server } = open({ to: 'Anna <anna@example.com>', subject: 'Lunch', text: '\n\n-- \nFynn' }, { ai: true, signatures: { a1: 'Fynn' } })
    const answer = streaming()
    server.on('POST ai/write', () => answer.response)
    expect(body().getAttribute('placeholder')).toBe('Write your message… ⌘J writes it with AI.')
    press(body(), 'j', { metaKey: true })
    expect(line()).toHaveFocus()
    expect(line().placeholder).toBe('What should it say?')
    type(line(), 'ask if Thursday still works')
    press(line(), 'Enter')
    await waitFor(() => expect(server.requests('POST ai/write')).toHaveLength(1))
    expect(server.requests('POST ai/write')[0].body).toMatchObject({ accountId: 'a1', to: 'Anna <anna@example.com>', subject: 'Lunch', instruction: 'ask if Thursday still works', text: '', selected: '', replying: false })
    expect(bar()).toHaveAttribute('aria-busy', 'true')

    answer.push({ text: 'Hi Anna, ' })
    await waitFor(() => expect(body().value).toBe('Hi Anna,\n\n-- \nFynn'))
    expect(body()).toHaveAttribute('readonly')
    answer.push({ text: 'does Thursday still work?\n' })
    answer.end()
    await waitFor(() => expect(bar()).toBeNull())
    expect(body().value).toBe('Hi Anna, does Thursday still work?\n\n-- \nFynn')
    expect(body()).not.toHaveAttribute('readonly')
    expect(body()).toHaveFocus()

    press(body(), 'z', { metaKey: true })
    expect(body().value).toBe('\n\n-- \nFynn')
  })

  it('rewrites only what is selected, with a quick instruction on ⌘1 to ⌘4', async () => {
    const { server } = open({ text: 'Hello Anna. See you on Thursday at the usual place.' }, { ai: true })
    const answer = streaming()
    server.on('POST ai/write', () => answer.response)
    body().focus()
    body().setSelectionRange(12, 51)
    press(body(), 'j', { metaKey: true })
    expect(line().placeholder).toBe('How should the selection change? ↵ alone fixes spelling.')
    expect(screen.getByRole('button', { name: 'Shorter' })).toHaveAttribute('title', '⌘1')
    press(line(), '1', { metaKey: true })
    await waitFor(() => expect(server.requests('POST ai/write')).toHaveLength(1))
    expect(server.requests('POST ai/write')[0].body).toMatchObject({ instruction: 'Shorter', text: 'Hello Anna. See you on Thursday at the usual place.', selected: 'See you on Thursday at the usual place.' })
    answer.push({ text: 'See you Thursday.' })
    answer.end()
    await waitFor(() => expect(bar()).toBeNull())
    expect(body().value).toBe('Hello Anna. See you Thursday.')
  })

  it('rewrites all that is written, or drafts a reply to an empty one', async () => {
    const { server } = open({ text: 'teh draft', inReplyTo: '<m1@example.com>', quote: '<p>Can we meet?</p>' }, { ai: true })
    server.on('POST ai/write', () => new Response('{"text":"The draft."}\n'))
    press(body(), 'j', { metaKey: true })
    expect(line().placeholder).toBe('How should it change? ↵ alone fixes spelling.')
    press(line(), 'Enter')
    await waitFor(() => expect(body().value).toBe('The draft.'))
    expect(server.requests('POST ai/write')[0].body).toMatchObject({ instruction: '', text: 'teh draft', quote: '<p>Can we meet?</p>', replying: true })

    type(body(), '')
    press(body(), 'j', { metaKey: true })
    expect(line().placeholder).toBe('What should the reply say? ↵ alone drafts one.')
  })

  it('gives the model the plain-text mail a reply answers, which is quoted in the text below the signature', async () => {
    const { server } = open({ text: '\n\n-- \nFynn\n\nOn Mon, Anna wrote:\n> Can we meet on Thursday?', inReplyTo: '<m1@example.com>' }, { ai: true, signatures: { a1: 'Fynn' } })
    server.on('POST ai/write', () => new Response('{"text":"Yes."}\n'))
    press(body(), 'j', { metaKey: true })
    expect(line().placeholder).toBe('What should the reply say? ↵ alone drafts one.')
    press(line(), 'Enter')
    await waitFor(() => expect(server.requests('POST ai/write')).toHaveLength(1))
    const asked = server.requests('POST ai/write')[0].body as { text: string; original: string }
    expect(asked.text).toBe('')
    expect(asked.original).toBe('On Mon, Anna wrote:\n> Can we meet on Thursday?')
    await waitFor(() => expect(body().value).toContain('Yes.'))
    // What it wrote goes above the signature, the quote stays below.
    expect(body().value).toBe('Yes.\n\n-- \nFynn\n\nOn Mon, Anna wrote:\n> Can we meet on Thursday?')
  })

  it('gives the model the plain-text mail a forward passes on, though that mail has no Message-ID', async () => {
    const mail = { subject: 'Lunch', from: { name: 'Anna', address: 'anna@example.com' }, replyTo: [], to: [], cc: [], date: '2026-10-20T10:00:00.000Z', references: [], html: null, text: 'Can we meet on Thursday?', attachments: [], unsubscribe: false }
    const { server } = open(replyDraft('forward', mail as Message, me, 'Fynn'), { ai: true, signatures: { a1: 'Fynn' } })
    server.on('POST ai/write', () => new Response('{"text":"See below."}\n'))
    press(body(), 'j', { metaKey: true })
    press(line(), 'Enter')
    await waitFor(() => expect(server.requests('POST ai/write')).toHaveLength(1))
    const asked = server.requests('POST ai/write')[0].body as { original?: string; replying: boolean }
    expect(asked.original).toContain('Can we meet on Thursday?')
    expect(asked.replying).toBe(false)
  })

  // The server refuses to write with mail of an account left out of AI, which it knows by these; without them a reply
  // from another account sent that mail's quote to the model.
  it('names the mail a reply answers and a forward passes on, for the server to keep mail left out of AI from the model', async () => {
    const { server } = open({ text: '', inReplyTo: '<m1@work.org>', quote: '<p>The budget is 5 million</p>' }, { ai: true })
    server.on('POST ai/write', () => new Response('{"text":"Thanks."}\n'))
    press(body(), 'j', { metaKey: true })
    press(line(), 'Enter')
    await waitFor(() => expect(server.requests('POST ai/write')).toHaveLength(1))
    expect(server.requests('POST ai/write')[0].body).toMatchObject({ inReplyTo: '<m1@work.org>' })
    cleanup()

    const forward = open({ text: '', forwarding: '<m2@work.org>', forward: true, quote: '<p>The budget is 5 million</p>' }, { ai: true })
    forward.server.on('POST ai/write', () => new Response('{"text":"See below."}\n'))
    press(body(), 'j', { metaKey: true })
    press(line(), 'Enter')
    await waitFor(() => expect(forward.server.requests('POST ai/write')).toHaveLength(1))
    expect(forward.server.requests('POST ai/write')[0].body).toMatchObject({ forwarding: '<m2@work.org>' })
  })

  it('says so when the model wrote nothing, keeping the line open and the text as it was', async () => {
    const { server } = open({ text: 'Hello Anna.' }, { ai: true })
    server.on('POST ai/write', () => new Response('{"text":"  "}\n'))
    press(body(), 'j', { metaKey: true })
    press(line(), 'Enter')
    await waitFor(() => expect(bar()!.textContent).toContain('wrote nothing'), { timeout: 1500 })
    expect(body().value).toBe('Hello Anna.')
    expect(bar()).not.toBeNull()
  })

  it('stops on Esc, keeping what came, and stays in the composer', async () => {
    const { server, onClose } = open({}, { ai: true })
    const answer = streaming()
    server.on('POST ai/write', () => answer.response)
    press(body(), 'j', { metaKey: true })
    type(line(), 'a long letter')
    press(line(), 'Enter')
    answer.push({ text: 'Dear Anna, ' })
    await waitFor(() => expect(body().value).toBe('Dear Anna,'))
    press(line(), 'Escape')
    expect(bar()).toBeNull()
    answer.push({ text: 'and more' })
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(body().value).toBe('Dear Anna,')
    expect(body()).not.toHaveAttribute('readonly')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('says why it could not write, before or while it does', async () => {
    const { server } = open({}, { ai: true })
    server.on('POST ai/write', () => {
      throw new Refusal('Anthropic didn’t accept the key.', 409)
    })
    press(body(), 'j', { metaKey: true })
    press(line(), 'Enter')
    await waitFor(() => expect(bar()!.textContent).toContain('accept the key'), { timeout: 1500 })
    expect(bar()).not.toBeNull()

    server.on('POST ai/write', () => new Response('{"text":"Half"}\n{"error":"The server answered 500: overloaded"}\n'))
    press(line(), 'Enter')
    await waitFor(() => expect(bar()!.textContent).toContain('overloaded'), { timeout: 1500 })
    expect(body().value).toBe('Half')
  })

  it('opens from its button in the footer too', () => {
    open({}, { ai: true })
    fireEvent.click(screen.getByRole('button', { name: /Write with AI/ }))
    expect(bar()).not.toBeNull()
  })
})

describe('booking', () => {
  it('puts the booking link in for {booking_link}, and offers Share availability only with one', () => {
    open({ text: 'Book a call: {booking_link}\n' }, { bookingLink: 'https://book.example.com/book/me-abc234' })
    expect(body().value).toBe('Book a call: https://book.example.com/book/me-abc234\n')
    expect(screen.getByRole('button', { name: 'Share availability' })).toBeTruthy()
    cleanup()
    open({ text: '{booking_link}' })
    expect(body().value).toBe('{booking_link}')
    expect(screen.queryByRole('button', { name: 'Share availability' })).toBeNull()
  })
})

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect } from 'vitest'
import { account, day, FakeServer, mail } from './fake-backend'
import { App } from '../ui/src/App'
import type { RichText } from '../ui/src/compose/Editor'
import { describe as describeTime } from '../ui/src/times'
import { fieldRow } from './recipients'

export const me = account('a1', 'me@example.com', 'Me')
export const anna = { name: 'Anna Schmidt', address: 'anna@example.com' }
export const ben = { name: 'Ben Okafor', address: 'ben@example.com' }
export const shop = { name: 'Shop News', address: 'news@shop.example' }
export const self = { name: 'Me', address: 'me@example.com' }

export function inbox() {
  return new FakeServer({
    accounts: [me],
    mail: [
      mail({ subject: 'Lunch on Friday?', messageId: '<lunch-1@test>', from: anna, seen: true, date: day(11) }),
      mail({ folder: 'Sent', subject: 'Re: Lunch on Friday?', messageId: '<lunch-2@test>', parents: ['<lunch-1@test>'], from: self, to: [anna], seen: true, date: day(12) }),
      mail({ subject: 'Re: Lunch on Friday?', messageId: '<lunch-3@test>', parents: ['<lunch-1@test>', '<lunch-2@test>'], from: anna, date: day(13) }),
      mail({ subject: 'Quarterly numbers', messageId: '<numbers@test>', from: ben, date: day(14) }),
      mail({ subject: 'Autumn sale', messageId: '<sale@test>', from: shop, seen: true, date: day(10) }),
    ],
  })
}

export const files = [
  { index: 0, filename: 'q3.pdf', contentType: 'application/pdf', size: 12 },
  { index: 2, filename: 'notes.txt', contentType: 'text/plain', size: 18 },
]

export function twoAccounts(second = account('a2', 'me@work.org', 'Me at work')) {
  return new FakeServer({
    accounts: [me, second],
    mail: [
      mail({ subject: 'Home news', from: anna, date: day(10) }),
      mail({ subject: 'Home again', from: anna, date: day(11) }),
      mail({ accountId: 'a2', subject: 'Work news', from: ben, to: [{ address: second.email }], date: day(12) }),
    ],
  })
}

export async function start(server = inbox()) {
  server.install()
  render(<App />)
  await waitFor(() => {
    if (document.querySelector('.welcome-start')) return
    const [first] = server.requests('GET messages')
    expect(first?.result).toBeDefined()
    expect(document.querySelector('.spinner:not(.end .spinner)')).toBeNull()
    expect(first.result.messages.length ? document.querySelector('.list-row') : document.querySelector('.empty')).toBeTruthy()
  })
  return server
}

export const onScreen = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.closest('[hidden]'))
export const firstShown = (selector: string) => onScreen(selector)[0] ?? null
export const rows = () => onScreen('.list-row')
export const subjects = () => onScreen('.list-row .subject').map((s) => s.textContent)
export const selected = () => firstShown('.list-row[data-selected] .subject')?.textContent
export const picked = () => parseInt(document.querySelector('.picked')?.textContent ?? '0')
export const toast = () => screen.getByRole('status')
export const title = () => document.querySelector('header h1')?.firstChild?.textContent
export const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init })
export const go = (key: string) => (press('g'), press(key))
export const reading = () => firstShown('.reader')
export const whenShown = <T,>(find: () => Element | null | undefined, then: (shown: Element) => T) =>
  new Promise<T>((resolve) => {
    const changes = new MutationObserver(() => {
      const shown = find()
      if (shown) (changes.disconnect(), resolve(then(shown)))
    })
    changes.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true })
  })
export const focusedAsShown = (find: () => Element | null) => whenShown(find, (shown) => shown.contains(document.activeElement))
export const paletteItems = () => [...document.querySelectorAll('.palette-item > span:first-child')].map((s) => s.textContent)
export const field = (name: string) => fieldRow(name)?.querySelector('input, select') as HTMLInputElement | undefined
export const body = () => screen.getByPlaceholderText(/Write your message/) as RichText
export const chips = () => [...document.querySelectorAll<HTMLElement>('.composer .file-card-wrap')]
export const chipNames = () => chips().map((c) => c.querySelector('.file-card-name')?.textContent)
export const arriving = (chip: HTMLElement) => Boolean(chip.querySelector('.file-card.arriving'))
export const itemsOf = (server: FakeServer, subject: string) =>
  server.mail.filter((m) => m.folder === 'INBOX' && m.subject.endsWith(subject)).map(({ accountId, folder, uid, messageId }) => ({ accountId, folder, uid, messageId }))
export const inSentence = (at: Date) => describeTime(at).replace(/^T(oday|omorrow)/, 't$1')
export const header = () => within(document.querySelector('header.top') as HTMLElement)
export const searchField = () => screen.queryByRole('combobox', { name: 'Search' }) as HTMLInputElement | null
export const palette = () => within(document.querySelector('.palette') as HTMLElement)
export const item = (label: string) => (_: string, el: Element | null) => Boolean(el?.matches('.palette-item > span:first-child') && el.textContent === label)
export const command = (name: string) => {
  press('k', { metaKey: true })
  fireEvent.change(screen.getByPlaceholderText('Type a command or folder…'), { target: { value: name } })
  fireEvent.click(palette().getByText(item(name)))
}
export const typeInPalette = (placeholder: string, text: string) => fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: text } })
export const sidebarRow = (name: string | RegExp) => within(document.querySelector('.sidebar') as HTMLElement).getByRole('button', { name })
export const railItem = (name: string | RegExp) => within(document.querySelector('.section-rail') as HTMLElement).getByRole('button', { name })
export const sheet = () => within(document.querySelector('.sheet') as HTMLElement)
export const sidebar = () => document.querySelector<HTMLElement>('nav.sidebar')
export function folderItems(name: string) {
  const section = [...document.querySelectorAll<HTMLElement>('.sidebar-account')].find((s) => s.querySelector('.account-head .name')?.textContent === name)
  return section ? [...section.querySelectorAll<HTMLElement>('.item')] : []
}
export const dragTo = (type: 'dragover' | 'drop', target: HTMLElement, clientY: number) => fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientY }))
export const openFolder = (name: string, folder = 'Inbox') => fireEvent.click(folderItems(name).find((item) => item.querySelector('.name')?.textContent === folder)!)

export function runCommand(label: string) {
  press('k', { metaKey: true })
  const input = screen.getByPlaceholderText('Type a command or folder…')
  fireEvent.change(input, { target: { value: label } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

export async function toasted(text: string | RegExp) {
  await waitFor(() => expect(toast()).toHaveTextContent(text))
}

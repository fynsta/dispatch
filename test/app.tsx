import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect } from 'vitest'
import { account, day, FakeServer, mail } from './fake-backend'
import { App } from '../ui/src/App'
import type { RichText } from '../ui/src/compose/Editor'
import { describe as describeTime } from '../ui/src/times'

// What the tests of the whole window (ui/src/App*.test.tsx) share: an account's mail to start with, starting the app on it,
// and finding and pressing what shows.

export const me = account('a1', 'me@example.com', 'Me')
export const anna = { name: 'Anna Schmidt', address: 'anna@example.com' }
export const ben = { name: 'Ben Okafor', address: 'ben@example.com' }
export const shop = { name: 'Shop News', address: 'news@shop.example' }
export const self = { name: 'Me', address: 'me@example.com' }

/** One account's inbox: a newer message, a conversation answered from Sent, and an older newsletter. */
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

/** The files Ben's quarterly numbers come with, as the reader lists them. */
export const files = [
  { index: 0, filename: 'q3.pdf', contentType: 'application/pdf', size: 12 },
  { index: 2, filename: 'notes.txt', contentType: 'text/plain', size: 18 },
]

/** Two accounts with a message each, and one unread more in the first. */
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
  // Loaded once the first page has been answered and shown, or with no accounts the welcome shows. A request only sent
  // is not enough: keys pressed before its answer is in would act on an empty list.
  await waitFor(() => {
    if (document.querySelector('.welcome-start')) return
    const [first] = server.requests('GET messages')
    expect(first?.result).toBeDefined()
    // The spinner at the list's foot says more pages are there, not that the first is still to come.
    expect(document.querySelector('.spinner:not(.end .spinner)')).toBeNull()
    expect(first.result.messages.length ? document.querySelector('.list-row') : document.querySelector('.empty')).toBeTruthy()
  })
  return server
}

/** What `selector` finds on the page shown: pages kept under it or in other sections are hidden (Kept.tsx). */
export const onScreen = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.closest('[hidden]'))
/** The first that `selector` finds on the page shown, as `querySelector` would; null without one. */
export const firstShown = (selector: string) => onScreen(selector)[0] ?? null
export const rows = () => onScreen('.list-row')
export const subjects = () => rows().map((r) => r.querySelector('.subject')!.textContent)
export const selected = () => firstShown('.list-row[data-selected] .subject')?.textContent
export const picked = () => parseInt(document.querySelector('.picked')?.textContent ?? '0')
export const toast = () => screen.getByRole('status')
/** The head's title, without what it shows in muted words after it. */
export const title = () => document.querySelector('header h1')?.firstChild?.textContent
export const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init })
export const go = (key: string) => (press('g'), press(key))
export const reading = () => firstShown('.reader')
/**
 * Whether focus is in what `find` finds as soon as the page shows it, before React's effects have run: where waitFor
 * looks, and where a key pressed may land.
 */
export const focusedAsShown = (find: () => Element | null) =>
  new Promise<boolean>((resolve) => {
    const changes = new MutationObserver(() => {
      const shown = find()
      if (shown) (changes.disconnect(), resolve(shown.contains(document.activeElement)))
    })
    changes.observe(document.body, { childList: true, subtree: true, attributes: true })
  })
export const paletteItems = () => [...document.querySelectorAll('.palette-item > span:first-child')].map((s) => s.textContent)
export const field = (name: string) =>
  [...document.querySelectorAll('.composer .field')].find((f) => f.querySelector('span')?.textContent === name)?.querySelector('input, select') as HTMLInputElement | undefined
export const body = () => screen.getByPlaceholderText(/Write your message/) as RichText
export const chips = () => [...document.querySelectorAll<HTMLElement>('.composer .file-card-wrap')]
/** The names of the composer's files, as their cards show them. */
export const chipNames = () => chips().map((c) => c.querySelector('.file-card-name')?.textContent)
export const arriving = (chip: HTMLElement) => Boolean(chip.querySelector('.file-card.arriving'))
export const itemsOf = (server: FakeServer, subject: string) =>
  server.mail.filter((m) => m.folder === 'INBOX' && m.subject.endsWith(subject)).map(({ accountId, folder, uid, messageId }) => ({ accountId, folder, uid, messageId }))
/** How a time reads in the middle of a sentence, as the app's toasts say it. */
export const inSentence = (at: Date) => describeTime(at).replace(/^T(oday|omorrow)/, 't$1')
export const header = () => within(document.querySelector('header') as HTMLElement)
export const searchField = () => screen.queryByRole('combobox', { name: 'Search' }) as HTMLInputElement | null
export const palette = () => within(document.querySelector('.palette') as HTMLElement)
/** A command in the palette by its label, whose names are drawn apart, in italics. */
export const item = (label: string) => (_: string, el: Element | null) => Boolean(el?.matches('.palette-item > span:first-child') && el.textContent === label)
/** Runs a command from ⌘K by its name. */
export const command = (name: string) => {
  press('k', { metaKey: true })
  fireEvent.change(screen.getByPlaceholderText('Type a command or folder…'), { target: { value: name } })
  fireEvent.click(palette().getByText(item(name)))
}
export const typeInPalette = (placeholder: string, text: string) => fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: text } })
export const sidebarRow = (name: string | RegExp) => within(document.querySelector('.sidebar') as HTMLElement).getByRole('button', { name })
/** A section in the rail, or Settings at its foot, by its name. */
export const railItem = (name: string | RegExp) => within(document.querySelector('.section-rail') as HTMLElement).getByRole('button', { name })
export const sheet = () => within(document.querySelector('.sheet') as HTMLElement)
export const sidebar = () => document.querySelector<HTMLElement>('nav.sidebar')
/** The folders the sidebar lists under an account, by its name there. */
export function folderItems(name: string) {
  const section = [...document.querySelectorAll<HTMLElement>('.sidebar-account')].find((s) => s.querySelector('.account-head .name')?.textContent === name)
  return section ? [...section.querySelectorAll<HTMLElement>('.item')] : []
}
/** Drags over, or drops on, what is in the sidebar, as far down as `clientY`, which jsdom's drag events cannot carry. */
export const dragTo = (type: 'dragover' | 'drop', target: HTMLElement, clientY: number) => fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientY }))
/** Clicks a folder in the sidebar, under the account named. */
export const openFolder = (name: string, folder = 'Inbox') => fireEvent.click(folderItems(name).find((item) => item.querySelector('.name')?.textContent === folder)!)

/** ⌘K, the command's label, Enter: the first command it matches runs. */
export function runCommand(label: string) {
  press('k', { metaKey: true })
  const input = screen.getByPlaceholderText('Type a command or folder…')
  fireEvent.change(input, { target: { value: label } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

export async function toasted(text: string | RegExp) {
  await waitFor(() => expect(toast()).toHaveTextContent(text))
}

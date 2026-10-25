import { describe, expect, it } from 'vitest'
import { draggingMail, droppedMail } from './mailfiles'

// What the browser hands over of a file or a folder dropped, as FileSystemEntry has it.
const file = (name: string) => ({ isFile: true, isDirectory: false, name, file: (done: (f: File) => void) => done(new File([name], name)) })
const folder = (name: string, children: object[]) => {
  let read = false
  return { isFile: false, isDirectory: true, name, createReader: () => ({ readEntries: (done: (e: object[]) => void) => done(read ? [] : ((read = true), children)) }) }
}
const drop = (...entries: object[]) => ({ items: entries.map((e) => ({ webkitGetAsEntry: () => e })), files: [] }) as unknown as DataTransfer
const names = async (data: DataTransfer) => (await droppedMail(data))?.map((f) => f.name) ?? null

describe('mail dropped', () => {
  it('finds the mail in folders, as Apple Mail exports a mailbox, under the folder’s name', async () => {
    const appleMail = folder('Inbox.mbox', [file('Info.plist'), file('mbox'), file('table_of_contents'), folder('Receipts.mbox', [file('mbox')])])
    expect(await names(drop(appleMail, file('Hello.eml')))).toEqual(['Inbox.mbox', 'Receipts.mbox', 'Hello.eml'])
    expect(await names(drop(folder('Saved', [file('a.emlx'), file('notes.txt')])))).toEqual(['a.emlx'])
  })

  it('is none when anything but mail was dropped, which a new message takes instead', async () => {
    expect(await names(drop(file('Hello.eml'), file('plan.pdf')))).toBeNull()
    expect(await names(drop(folder('Photos', [file('a.jpg')])))).toBeNull()
  })

  it('tells mail being dragged by its kind, folders having none', () => {
    const dragging = (...types: string[]) => draggingMail({ items: types.map((type) => ({ kind: 'file', type })) } as unknown as DataTransfer)
    expect(dragging('message/rfc822', '')).toBe(true)
    expect(dragging('message/rfc822', 'application/pdf')).toBe(false)
    expect(dragging()).toBe(false)
  })
})

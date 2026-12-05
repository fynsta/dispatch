import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer } from '../../../test/fake-backend'
import { EventEditor } from './EventEditor'
import type { Account } from '../../../server/api/accounts.js'
import type { CalendarInfo, EventData } from '../../../server/api/calendar.js'
import { CalendarEvent } from '../../../server/calendar/calendarEvent.ts'

afterEach(() => vi.unstubAllGlobals())

const calendar = (source: string): CalendarInfo => ({ id: `${source}-cal`, source, name: 'Work', color: null, writable: true, hidden: false, error: null, checked: null })
const google: Account = { ...account('a1', 'me@gmail.com', 'Me'), kind: 'google' }
const link = (name: string) => `https://drive.google.com/file/d/${name}/view`

function open(accounts: Account[], data: EventData | null = null, eventColors: FakeServer['eventColors'] = {}) {
  const server = Object.assign(new FakeServer({ accounts }), { eventColors }).install()
  server.on('POST cloud/upload', ({ body }) => ({ link: link((body as { filename: string }).filename), scope: 'anyone' }))
  const onSave = vi.fn(async () => {})
  const event = data && new CalendarEvent(data)
  render(<EventEditor event={event} draft={event ? null : { summary: 'Review' }} calendars={accounts.map((a) => calendar(a.id))} accounts={accounts} onSave={onSave} onClose={() => {}} />)
  return { server, onSave, editor: screen.getByRole('dialog', { name: event ? 'Edit event' : 'New event' }) }
}

const pdf = () => new File(['%PDF'], 'Agenda.pdf', { type: 'application/pdf' })

describe('the notes', () => {
  it('leave out a Teams meeting’s block to join it, and keep it after them once changed', async () => {
    const block = `${'_'.repeat(40)}\nMicrosoft Teams meeting\n[Join the meeting now](https://teams.microsoft.com/l/meetup-join/1)\nMeeting ID: 312 456 789 012\n${'_'.repeat(40)}`
    const event = {
      id: 'review', calendar: 'a1-cal', calendarName: 'Work', uid: 'review', sequence: 0, summary: 'Review', location: '', description: `Bring the plans.\n\n${block}`,
      start: '2026-11-03T10:00:00.000Z', end: '2026-11-03T11:00:00.000Z', allDay: false, repeats: false, cancelled: false, organizer: null, attendees: [], files: [],
      url: null, meeting: 'https://teams.microsoft.com/l/meetup-join/1', writable: true, kind: 'microsoft', answer: null, mine: true, reminders: [10], timeZone: 'UTC', endTimeZone: null, repeat: null, fromGmail: false, guestsCanModify: false, birthday: null, mail: null, color: null,
    } satisfies EventData
    const { onSave, editor } = open([google], event)
    const notes = within(editor).getByRole('textbox', { name: 'Notes' })
    expect(notes).toHaveValue('Bring the plans.')
    fireEvent.change(notes, { target: { value: 'Bring the **budget**.' } })
    fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect((onSave.mock.calls[0] as unknown[])[2]).toEqual({ description: `Bring the **budget**.\n\n${block}` })
  })
})

describe('the calendar picker', () => {
  it('names each calendar with its account, as accounts’ calendars share names', () => {
    const work: Account = { ...account('a2', 'anna@launch.example', 'Anna'), label: 'LAUNCH' }
    const { editor } = open([google, work])
    expect(within(within(editor).getByLabelText('Calendar')).getAllByRole('option').map((o) => o.textContent)).toEqual(['me@gmail.com · Work', 'LAUNCH · Work'])
  })
})

describe('the color', () => {
  it('saves one picked from its calendar’s colors, with the new event', async () => {
    const { onSave, editor } = open([google], null, { 'a1-cal': [{ id: '11', color: 'red', name: 'Tomato' }] })
    fireEvent.click(await within(editor).findByRole('button', { name: 'Color' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tomato' }))
    expect(editor.style.getPropertyValue('--event')).toBe('#d50000')
    fireEvent.click(within(editor).getByRole('button', { name: /Make event/ }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect((onSave.mock.calls[0] as unknown[])[1]).toMatchObject({ color: { id: '11', color: 'red' } })
  })

  it('has no button where events can’t have colors', async () => {
    const { server, editor } = open([google])
    await waitFor(() => expect(server.calls.some((c) => c.path === 'calendars/a1-cal/colors')).toBe(true))
    expect(within(editor).queryByRole('button', { name: 'Color' })).toBeNull()
  })
})

describe('an event’s files', () => {
  it('are put in the account’s Drive and linked to from the event', async () => {
    const { server, onSave, editor } = open([google])
    fireEvent.change(within(editor).getByLabelText('Files'), { target: { files: [pdf()] } })
    expect(await within(editor).findByRole('link', { name: /^Agenda\.pdf/ })).toHaveAttribute('href', link('Agenda.pdf'))
    expect(server.requests('POST cloud/upload').map((r) => r.body)).toEqual([{ account: 'a1', filename: 'Agenda.pdf', contentType: 'application/pdf', content: btoa('%PDF') }])
    fireEvent.drop(editor, { dataTransfer: { types: ['Files'], files: [new File(['x'], 'Notes.txt', { type: 'text/plain' })] } })
    await waitFor(() => expect(server.requests('POST cloud/upload')).toHaveLength(2))
    fireEvent.click(within(editor).getByRole('button', { name: /Make event/ }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect((onSave.mock.calls[0] as unknown[])[1]).toMatchObject({
      files: [
        { name: 'Agenda.pdf', url: link('Agenda.pdf'), type: 'application/pdf' },
        { name: 'Notes.txt', url: link('Notes.txt'), type: 'text/plain' },
      ],
    })
  })

  it('are taken away with ×, sending only that they changed', async () => {
    const event = {
      id: 'review', calendar: 'a1-cal', calendarName: 'Work', uid: 'review', sequence: 0, summary: 'Review', location: '', description: '',
      start: '2026-11-03T10:00:00.000Z', end: '2026-11-03T11:00:00.000Z', allDay: false, repeats: false, cancelled: false, organizer: null, attendees: [],
      files: [{ name: 'Old.pdf', url: 'https://drive.google.com/file/d/old/view', type: 'application/pdf' }],
      url: null, meeting: null, writable: true, kind: 'google', answer: null, mine: true, reminders: [10], timeZone: 'UTC', endTimeZone: null, repeat: null, fromGmail: false, guestsCanModify: false, birthday: null, mail: null, color: null,
    } satisfies EventData
    const { onSave, editor } = open([google], event)
    fireEvent.click(within(editor).getByRole('button', { name: 'Remove Old.pdf' }))
    fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect((onSave.mock.calls[0] as unknown[])[2]).toEqual({ files: [] })
  })

  it('can’t be added to a calendar with no Drive or OneDrive to put them in', () => {
    const { editor } = open([account('a1', 'me@example.com', 'Me')])
    expect(within(editor).queryByRole('button', { name: /Add a file/ })).toBeNull()
  })
})

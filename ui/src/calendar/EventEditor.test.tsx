import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer } from '../../../test/fake-backend'
import { EventEditor } from './EventEditor'
import type { Account } from '../../../server/api/accounts.ts'
import { CalendarEvent, type CalendarEventFields, type CalendarInfo } from '../../../server/api/calendar.ts'

afterEach(() => vi.unstubAllGlobals())

const calendar = (source: string): CalendarInfo => ({ id: `${source}-cal`, source, name: 'Work', color: null, writable: true, hidden: false, error: null, checked: null })
const google: Account = { ...account('a1', 'me@gmail.com', 'Me'), kind: 'google' }
const link = (name: string) => `https://drive.google.com/file/d/${name}/view`

function open(accounts: Account[], data: CalendarEventFields | null = null, eventColors: FakeServer['eventColors'] = {}) {
  const server = Object.assign(new FakeServer({ accounts }), { eventColors }).install()
  server.on('POST cloud/upload', ({ body }) => ({ link: link((body as { filename: string }).filename), scope: 'anyone' }))
  const onSave = vi.fn(async () => true)
  const event = data && new CalendarEvent(data)
  render(<EventEditor event={event} draft={event ? null : { summary: 'Review' }} calendars={accounts.map((a) => calendar(a.id))} accounts={accounts} onSave={onSave} onClose={() => {}} />)
  return { server, onSave, editor: screen.getByRole('dialog', { name: event ? 'Edit event' : 'New event' }) }
}

const pdf = () => new File(['%PDF'], 'Agenda.pdf', { type: 'application/pdf' })

const review = {
  id: 'review', calendar: 'a1-cal', calendarName: 'Work', uid: 'review', sequence: 0, summary: 'Review', location: '', description: '',
  start: '2026-11-03T10:00:00.000Z', end: '2026-11-03T11:00:00.000Z', allDay: false, repeats: false, cancelled: false, organizer: null, attendees: [], files: [],
  url: null, meeting: null, writable: true, kind: 'google', answer: null, mine: true, reminders: [10], timeZone: 'UTC', endTimeZone: null, repeat: null, fromGmail: false, guestsCanModify: false, birthday: null, mail: null, color: null,
} satisfies CalendarEventFields

async function changesSaved({ editor, onSave }: Pick<ReturnType<typeof open>, 'editor' | 'onSave'>) {
  fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
  await waitFor(() => expect(onSave).toHaveBeenCalled())
  return (onSave.mock.calls[0] as unknown[])[2]
}

const setTime = (editor: HTMLElement, label: string, time: string) => {
  const field = within(editor).getByLabelText(label)
  fireEvent.focus(field)
  fireEvent.change(field, { target: { value: time } })
  fireEvent.keyDown(field, { key: 'Enter' })
}

const setDay = (editor: HTMLElement, label: string, day: number) => {
  fireEvent.click(within(editor).getByRole('button', { name: label }))
  fireEvent.click(within(within(editor).getByRole('dialog', { name: label })).getByText(String(day)))
}

describe('the time', () => {
  it('ends as long after a new start as before', async () => {
    const opened = open([google], { ...review, end: '2026-11-03T11:30:00.000Z' })
    setTime(opened.editor, 'Start time', '23:00')
    expect(await changesSaved(opened)).toMatchObject({ start: '2026-11-03T23:00:00.000Z', end: '2026-11-04T00:30:00.000Z' })
  })

  it('keeps an all-day event’s length when its first day moves', async () => {
    const opened = open([google], { ...review, allDay: true, start: '2026-11-03', end: '2026-11-06', reminders: [] })
    setDay(opened.editor, 'Start date', 10)
    expect(await changesSaved(opened)).toMatchObject({ start: '2026-11-10', end: '2026-11-13', allDay: true })
  })

  it('ends the next day at a time before the start', async () => {
    const opened = open([google], review)
    setTime(opened.editor, 'End time', '02:00')
    expect(await changesSaved(opened)).toMatchObject({ end: '2026-11-04T02:00:00.000Z' })
  })

  it('ends on its own day again once a mistyped end is put right', async () => {
    const opened = open([google], review)
    setTime(opened.editor, 'End time', '09:00')
    setTime(opened.editor, 'End time', '12:00')
    expect(await changesSaved(opened)).toMatchObject({ end: '2026-11-03T12:00:00.000Z' })
  })

  it('keeps the end day picked', async () => {
    const opened = open([google], { ...review, start: '2026-11-14T10:00:00.000Z', end: '2026-11-15T09:00:00.000Z' })
    setDay(opened.editor, 'End date', 15)
    setTime(opened.editor, 'End time', '12:00')
    expect(await changesSaved(opened)).toMatchObject({ end: '2026-11-15T12:00:00.000Z' })
  })

  it('repeats from once to 999 times', () => {
    const { editor } = open([google], { ...review, repeats: true, repeat: 'FREQ=DAILY;COUNT=10' })
    const times = within(editor).getByRole('spinbutton', { name: 'Times' })
    const leaveWith = (value: string) => (fireEvent.change(times, { target: { value } }), fireEvent.blur(times))
    leaveWith('-3')
    expect(times).toHaveValue(1)
    leaveWith('5000')
    expect(times).toHaveValue(999)
    leaveWith('2.6')
    expect(times).toHaveValue(3)
  })

  it('drops the error once the start or a time zone changes', () => {
    const { editor } = open([google], { ...review, start: '2026-11-10T10:00:00.000Z', end: '2026-11-11T09:00:00.000Z' })
    const save = () => fireEvent.click(within(editor).getByRole('button', { name: /Save/ }))
    setDay(editor, 'End date', 10)
    save()
    expect(within(editor).getByRole('alert')).toHaveTextContent('The event ends before it starts.')
    fireEvent.change(within(editor).getByLabelText('Time zone'), { target: { value: 'Asia/Tokyo' } })
    expect(within(editor).queryByRole('alert')).toBeNull()
    save()
    expect(within(editor).getByRole('alert')).toBeVisible()
    setTime(editor, 'Start time', '08:00')
    expect(within(editor).queryByRole('alert')).toBeNull()
  })
})

describe('the meeting link', () => {
  it('is asked for again on a calendar that makes none', () => {
    const { editor } = open([google, account('a2', 'me@example.com', 'Me')])
    const pickCalendar = (id: string) => fireEvent.change(within(editor).getByLabelText('Calendar'), { target: { value: id } })
    fireEvent.click(within(editor).getByRole('button', { name: 'Or make a Google Meet link' }))
    pickCalendar('a2-cal')
    expect(within(editor).getByLabelText('Meeting link')).toBeVisible()
    pickCalendar('a1-cal')
    expect(within(editor).getByText(/A Google Meet link is made with the event/)).toBeVisible()
    pickCalendar('a2-cal')
    fireEvent.change(within(editor).getByLabelText('Meeting link'), { target: { value: 'https://zoom.example/j/1' } })
    pickCalendar('a1-cal')
    expect(within(editor).getByLabelText('Meeting link')).toHaveValue('https://zoom.example/j/1')
  })
})

describe('the reminders', () => {
  it('are changed, added and removed', async () => {
    const opened = open([google], { ...review, reminders: [10, 7] })
    const { editor } = opened
    expect(within(editor).getByLabelText('Reminder 2')).toHaveDisplayValue('7 minutes before')
    fireEvent.change(within(editor).getByLabelText('Reminder 1'), { target: { value: '60' } })
    fireEvent.click(within(editor).getByRole('button', { name: 'Remove reminder 2' }))
    fireEvent.click(within(editor).getByRole('button', { name: 'Add another' }))
    expect(await changesSaved(opened)).toEqual({ reminders: [60, 0] })
  })

  it('can’t be added once each time is taken', () => {
    const { editor } = open([google], { ...review, allDay: true, start: '2026-11-03', end: '2026-11-04', reminders: [-540, 900, 2340] })
    fireEvent.click(within(editor).getByRole('button', { name: 'Add another' }))
    expect(within(editor).getByLabelText('Reminder 4')).toHaveDisplayValue('A week before at 9:00')
    expect(within(editor).queryByRole('button', { name: 'Add another' })).toBeNull()
  })

  it('turn to an all-day event’s own unless changed', () => {
    const { editor } = open([google], review)
    fireEvent.click(within(editor).getByLabelText('All day'))
    expect(within(editor).getByText('No reminder')).toBeVisible()
    fireEvent.click(within(editor).getByRole('button', { name: 'Add a reminder' }))
    expect(within(editor).getByLabelText('Reminder 1')).toHaveDisplayValue('On the day at 9:00')
    fireEvent.click(within(editor).getByLabelText('All day'))
    expect(within(editor).getByLabelText('Reminder 1')).toHaveDisplayValue('540 minutes after it starts')
  })
})

describe('the repeat', () => {
  const pickRepeat = (editor: HTMLElement, typed: string) => {
    fireEvent.click(within(editor).getByTitle('How it repeats'))
    const field = screen.getByPlaceholderText(/How does “Review” repeat/)
    fireEvent.change(field, { target: { value: typed } })
    fireEvent.keyDown(field, { key: 'Enter' })
  }

  it('keeps the end it had when another is picked', async () => {
    const opened = open([google], { ...review, repeats: true, repeat: 'FREQ=WEEKLY;COUNT=5' })
    expect(within(opened.editor).getByLabelText('Times')).toHaveValue(5)
    pickRepeat(opened.editor, 'every 3 days')
    expect(await changesSaved(opened)).toEqual({ repeat: 'FREQ=DAILY;INTERVAL=3;COUNT=5' })
  })

  it('goes on forever until given an end', async () => {
    const opened = open([google], review)
    pickRepeat(opened.editor, 'every week')
    const ends = within(opened.editor).getByLabelText('Ends')
    expect(ends).toHaveDisplayValue('Forever')
    fireEvent.change(ends, { target: { value: 'after' } })
    fireEvent.change(within(opened.editor).getByLabelText('Times'), { target: { value: '3' } })
    expect(await changesSaved(opened)).toEqual({ repeat: 'FREQ=WEEKLY;COUNT=3' })
  })
})

describe('the notes', () => {
  it('leave out a Teams meeting’s block to join it, and keep it after them once changed', async () => {
    const block = `${'_'.repeat(40)}\nMicrosoft Teams meeting\n[Join the meeting now](https://teams.microsoft.com/l/meetup-join/1)\nMeeting ID: 312 456 789 012\n${'_'.repeat(40)}`
    const opened = open([google], { ...review, description: `Bring the plans.\n\n${block}`, meeting: 'https://teams.microsoft.com/l/meetup-join/1', kind: 'microsoft' })
    const notes = within(opened.editor).getByRole('textbox', { name: 'Notes' })
    expect(notes).toHaveValue('Bring the plans.')
    fireEvent.change(notes, { target: { value: 'Bring the **budget**.' } })
    expect(await changesSaved(opened)).toEqual({ description: `Bring the **budget**.\n\n${block}` })
  })
})

describe('the guests', () => {
  const save = (editor: HTMLElement) => fireEvent.click(within(editor).getByRole('button', { name: /Make event|Save/ }))

  it('are not saved while one has no address, and it is named', async () => {
    const { onSave, editor } = open([google])
    const guests = within(editor).getByLabelText('Guests')
    fireEvent.change(guests, { target: { value: 'anna@example.com, Ben Okafor' } })
    save(editor)
    expect(await within(editor).findByText('“Ben Okafor” isn’t an email address.')).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('do not hold up another change when they came without an address', async () => {
    const event = {
      id: 'review', calendar: 'a1-cal', calendarName: 'Work', uid: 'review', sequence: 0, summary: 'Review', location: '', description: '',
      start: '2026-11-03T10:00:00.000Z', end: '2026-11-03T11:00:00.000Z', allDay: false, repeats: false, cancelled: false, organizer: null,
      attendees: [{ name: 'Room 4', address: '', status: 'accepted' }], files: [],
      url: null, meeting: null, writable: true, kind: 'google', answer: null, mine: true, reminders: [10], timeZone: 'UTC', endTimeZone: null, repeat: null, fromGmail: false, guestsCanModify: false, birthday: null, mail: null, color: null,
    } satisfies CalendarEventFields
    const { onSave, editor } = open([google], event)
    fireEvent.change(within(editor).getByLabelText('Title'), { target: { value: 'Budget review' } })
    save(editor)
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect((onSave.mock.calls[0] as unknown[])[2]).toEqual({ summary: 'Budget review' })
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
    const opened = open([google], { ...review, files: [{ name: 'Old.pdf', url: link('old'), type: 'application/pdf' }] })
    fireEvent.click(within(opened.editor).getByRole('button', { name: 'Remove Old.pdf' }))
    expect(await changesSaved(opened)).toEqual({ files: [] })
  })

  it('can’t be added to a calendar with no Drive or OneDrive to put them in', () => {
    const { editor } = open([account('a1', 'me@example.com', 'Me')])
    expect(within(editor).queryByRole('button', { name: /Add a file/ })).toBeNull()
  })
})

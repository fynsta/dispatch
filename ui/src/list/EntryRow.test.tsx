import { afterEach, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { setLanguage } from '../i18n'
import { eventEntry } from './entries'
import { EntryRow } from './EntryRow'
import type { Occurrence } from '../../../server/api/calendar.js'

afterEach(() => setLanguage('en'))

it('shows an event’s weekday in Dispatch’s language', () => {
  setLanguage('de')
  const entry = eventEntry({ id: 'lunch', summary: 'Lunch', start: '2026-10-22T12:00:00', end: '2026-10-22T13:00:00', allDay: false } as Occurrence)
  const { container } = render(<EntryRow entry={entry} selected={false} checked={false} selecting={false} context={{ lists: [], accounts: [], isOwn: () => false }} onOpen={() => {}} onCheck={() => {}} />)
  expect(container.querySelector('.result-day small')?.textContent).toMatch(/^Do\.?$/)
})

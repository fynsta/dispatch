import { afterEach, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { setLanguage } from '../i18n'
import { eventEntry } from './entries'
import { EntryRow } from './EntryRow'
import { occurrence } from '../../../test/fake-backend'

afterEach(() => setLanguage('en'))

it('shows an event’s weekday in Dispatch’s language', () => {
  setLanguage('de')
  const entry = eventEntry(occurrence('Lunch', '2026-10-22T12:00:00', '2026-10-22T13:00:00', { id: 'lunch' }))
  const { container } = render(<EntryRow entry={entry} selected={false} checked={false} selecting={false} context={{ lists: [], accounts: [], isOwn: () => false }} onOpen={() => {}} onCheck={() => {}} />)
  expect(container.querySelector('.result-day small')?.textContent).toMatch(/^Do\.?$/)
})

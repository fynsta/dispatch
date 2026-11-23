import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api'
import { outboxActions } from './outbox'
import { standIn } from '../../../test/stand-in'

vi.mock('../api', { spy: true })

const actions = (waiting: { id: string; accountId?: string; place: string; what: string }[]) => {
  const setOverlay = vi.fn()
  const ops = outboxActions({
    accountOf: (id?: string | null) => (id === 'a1' ? { id: 'a1', email: 'kim@example.com' } : undefined),
    notify: vi.fn(),
    setOverlay,
    outbox: { offline: ['a1'], waiting },
    scheduled: { sends: [] },
    refreshOutbox: vi.fn(),
    refreshScheduled: vi.fn(),
    editScheduled: vi.fn(),
    reload: vi.fn(),
  } as unknown as Parameters<typeof outboxActions>[0])
  return { ...ops, setOverlay }
}

describe('clicking an offline account’s sign', () => {
  beforeEach(() => standIn(api, { call: () => Promise.resolve({ offline: ['a1'] }) }))

  it('tries again at once when nothing waits for the account', () => {
    const { showWaiting, setOverlay } = actions([])
    showWaiting('a1')
    expect(setOverlay).not.toHaveBeenCalled()
    expect(api.call).toHaveBeenCalledWith('POST /api/outbox/retry')
  })

  it('lists what waits, to call off, when something does', () => {
    const { showWaiting, setOverlay } = actions([{ id: 'w1', accountId: 'a1', place: 'kim@example.com', what: 'Move 1 message' }])
    showWaiting('a1')
    expect(setOverlay.mock.calls[0][0].commands.map((c: { label: string }) => c.label)).toEqual(['Call off: Move 1 message', 'Try again now'])
    expect(api.call).not.toHaveBeenCalled()
  })

  it('lists what waits in other areas beside mail', () => {
    const { showWaiting, setOverlay } = actions([
      { id: 'w1', accountId: 'a1', place: 'kim@example.com', what: 'Move 1 message' },
      { id: 'calendars:4', accountId: 'a1', place: 'kim@example.com', what: 'Change “Standup”' },
      { id: 'people:2', place: 'CardDAV', what: 'Save Anna' },
    ])
    showWaiting()
    const commands = setOverlay.mock.calls[0][0].commands
    expect(commands.map((c: { label: string; group: string }) => [c.label, c.group])).toEqual([
      ['Call off: Move 1 message', 'Waiting for kim@example.com'],
      ['Call off: Change “Standup”', 'Waiting for kim@example.com'],
      ['Call off: Save Anna', 'Waiting for CardDAV'],
      ['Try again now', 'Offline'],
    ])
    commands[2].run()
    expect(api.call).toHaveBeenCalledWith('POST /api/outbox/cancel', { id: 'people:2' })
  })
})

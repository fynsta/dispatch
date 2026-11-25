import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { mailEntry, taskEntry, type Entry } from './entries'
import { useEntries } from './useEntries'
import { threadsOf } from '../mail/threads'
import type { Summary } from '../../../server/api/mail.js'
import type { Task } from '../../../server/api/tasks.js'

const task = (id: string) => taskEntry({ id, title: id } as Task)
const tasks = (...ids: string[]) => ids.map(task)

function listed(initial: Entry[], options?: { unlisted?: string; renamed?: Record<string, string> }) {
  return renderHook(({ entries, unlisted, renamed }: { entries: Entry[]; unlisted?: string; renamed?: Record<string, string> }) => useEntries(entries, { unlisted, renamed }), {
    initialProps: { entries: initial, ...options },
  })
}
const ids = (list: Iterable<string>) => [...list].sort()

describe('useEntries', () => {
  it('selects the first entry until another is', () => {
    const { result } = listed(tasks('a', 'b'))
    expect(result.current.selected?.id).toBe('task a')
    act(() => void result.current.step(1))
    expect(result.current.selected?.id).toBe('task b')
    act(() => void result.current.step(1))
    expect(result.current.selected?.id).toBe('task b')
  })

  it('stays on its entry as others come above it', () => {
    const { result, rerender } = listed(tasks('a', 'b'))
    act(() => result.current.select('task b'))
    rerender({ entries: tasks('new', 'a', 'b') })
    expect(result.current.selected?.id).toBe('task b')
    expect(result.current.index).toBe(2)
  })

  it('selects the one in its place when it leaves, and it again when it comes back', () => {
    const { result, rerender } = listed(tasks('a', 'b', 'c'))
    act(() => result.current.select('task b'))
    rerender({ entries: tasks('a', 'c') })
    expect(result.current.selected?.id).toBe('task c')
    expect(result.current.selectedLeftAt.current).toBeGreaterThan(0)
    rerender({ entries: tasks('a', 'b', 'c') })
    expect(result.current.selected?.id).toBe('task b')
  })

  it('follows an entry renamed, as one made gets the server’s id', () => {
    const { result, rerender } = listed(tasks('new', 'b'))
    expect(result.current.selected?.id).toBe('task new')
    rerender({ entries: tasks('b', 'made'), renamed: { 'task new': 'task made' } })
    expect(result.current.selected?.id).toBe('task made')
  })

  it('keeps an unlisted entry selected', () => {
    const { result, rerender } = listed(tasks('a'), { unlisted: 'mail x' })
    act(() => result.current.select('mail x'))
    rerender({ entries: tasks('a', 'b'), unlisted: 'mail x' })
    expect(result.current.selectedId).toBe('mail x')
    expect(result.current.selected).toBeUndefined()
  })

  it('follows a conversation whose id changes as an older message loads', () => {
    const newer = { id: 'a:INBOX:3', accountId: 'a', folder: 'INBOX', uid: 3, messageId: '<3@x>', parents: ['<2@x>'], threadId: null, from: {}, to: [], subject: 'Hi', date: '2026-10-03T10:00:00Z' } as unknown as Summary
    const older = { ...newer, id: 'a:INBOX:2', uid: 2, messageId: '<2@x>', parents: ['<1@x>'], date: '2026-10-02T10:00:00Z' }
    const before = threadsOf([newer]).map(mailEntry)
    const after = threadsOf([older, newer]).map(mailEntry)
    expect(after[0].id).not.toBe(before[0].id)
    const { result, rerender } = listed([task('t'), ...before])
    act(() => (result.current.select(before[0].id), result.current.check(before[0].id)))
    rerender({ entries: [task('t'), ...after] })
    expect(result.current.selectedId).toBe(after[0].id)
    expect(ids(result.current.checked)).toEqual([after[0].id])
  })

  it('checks one, a range from the last checked, and drops those that leave', () => {
    const { result, rerender } = listed(tasks('a', 'b', 'c', 'd'))
    act(() => result.current.check('task b'))
    act(() => result.current.check('task d', true))
    expect(result.current.checkedEntries.map((e) => e.id)).toEqual(['task b', 'task c', 'task d'])
    act(() => result.current.check('task c'))
    expect(ids(result.current.checked)).toEqual(['task b', 'task d'])
    rerender({ entries: tasks('a', 'b', 'c') })
    expect(ids(result.current.checked)).toEqual(['task b'])
  })

  it('extends the checked ones as ⇧J goes, and acts on them over the selected one', () => {
    const { result } = listed(tasks('a', 'b', 'c'))
    expect(result.current.actedOn.map((e) => e.id)).toEqual(['task a'])
    act(() => result.current.extend(1))
    act(() => result.current.extend(1))
    expect(result.current.selected?.id).toBe('task c')
    expect(result.current.actedOn.map((e) => e.id)).toEqual(['task a', 'task b', 'task c'])
    act(() => result.current.uncheckAll())
    act(() => result.current.checkAll())
    expect(result.current.checkedEntries).toHaveLength(3)
  })
})

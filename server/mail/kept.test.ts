import { afterEach, describe, expect, it, vi } from 'vitest'
import * as kept from './kept.ts'
import * as reach from '../net/reach.ts'

const draft = (subject) => ({ accountId: 'a1', to: 'anna@example.com', cc: '', bcc: '', subject, text: 'Hi', attachments: [] })

afterEach(() => {
  kept.stop()
  for (const k of kept.list()) kept.forget(k.id)
  reach.reset()
})

describe('drafts kept on this Mac', () => {
  it('keeps a draft as it is written, and lets it go', () => {
    kept.keep('k1', draft('Plans'))
    expect(kept.list()).toEqual([{ id: 'k1', draft: draft('Plans'), open: true, at: expect.any(String), version: expect.any(String) }])
    kept.keep('k1', draft('Plans, again'))
    expect(kept.list().map((k) => k.draft.subject)).toEqual(['Plans, again'])
    kept.forget('k1')
    expect(kept.list()).toEqual([])
  })

  it('takes no ID that could name another file', () => {
    expect(() => kept.keep('../accounts', draft('Plans'))).toThrow()
  })

  it('saves to Drafts what was left open when Dispatch quit', async () => {
    kept.keep('open', draft('Left open'))
    kept.keep('closed', draft('Closed offline'), { open: false })
    const save = vi.fn(async () => ({ accountId: 'a1', folder: 'Drafts', uid: 9 }))
    const saved = vi.fn()
    kept.start(save, saved)
    await vi.waitFor(() => expect(kept.list()).toEqual([]))
    expect(save.mock.calls.map(([d]) => d.subject).sort()).toEqual(['Closed offline', 'Left open'])
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ id: 'closed', draft: { ...draft('Closed offline'), saved: { accountId: 'a1', folder: 'Drafts', uid: 9 } } }))
  })

  it('saves to Drafts what a page that went away left open', async () => {
    const save = vi.fn(async () => ({ accountId: 'a1', folder: 'Drafts', uid: 9 }))
    kept.start(save)
    kept.keep('left', draft('Left open'), { page: 'p1' })
    kept.keep('other', draft('In another window'), { page: 'p2' })
    kept.keep('moved', draft('Handed over'), { page: 'p1' })
    kept.keep('moved', draft('Handed over'), { page: 'p2' })
    expect(kept.closeLeftBy('p1')).toBe(true)
    await vi.waitFor(() => expect(kept.list().map((k) => k.id).sort()).toEqual(['moved', 'other']))
    expect(save.mock.calls.map(([d]) => d.subject)).toEqual(['Left open'])
    expect(kept.closeLeftBy('p1')).toBe(false)
  })

  it('keeps what Drafts can’t take yet', async () => {
    kept.start(async () => {
      throw Object.assign(new Error('imap.example.com can’t be reached.'), { code: 'ECONNREFUSED' })
    })
    kept.keep('k1', draft('Offline'), { open: false })
    kept.keep('k2', draft('Being written'))
    await kept.settle()
    expect(kept.list().map(({ id, open, error }) => ({ id, open, error }))).toEqual(
      expect.arrayContaining([
        { id: 'k1', open: false, error: 'imap.example.com can’t be reached.' },
        { id: 'k2', open: true, error: undefined },
      ]),
    )
  })

  it('leaves a draft opened again to the composer that has it', async () => {
    let finish
    kept.start(() => new Promise((resolve) => (finish = resolve)))
    kept.keep('k1', draft('Offline'), { open: false })
    const settling = kept.settle()
    await vi.waitFor(() => expect(finish).toBeDefined())
    kept.keep('k1', draft('Written on'))
    finish({ accountId: 'a1', folder: 'Drafts', uid: 3 })
    await settling
    expect(kept.list().map((k) => k.draft.subject)).toEqual(['Written on'])
  })
})

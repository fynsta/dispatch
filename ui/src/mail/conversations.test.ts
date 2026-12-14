import { beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../../test/stand-in'
import * as api from '../api'
import { conversationStore } from './conversations'
import { Thread } from './threads'
import type { Summary } from '../../../server/api/mail.ts'

vi.mock('../api', { spy: true })

const message = { id: '1', accountId: 'a', folder: 'INBOX', threadId: 't', messageId: '<1@x>', parents: [] as string[] } as Summary
const thread = new Thread([message], 't')

let answers: ((found: Summary[]) => void)[]
beforeEach(() => {
  answers = []
  standIn(api, { call: () => new Promise((resolve) => answers.push(resolve)) })
})

describe('whole conversations fetched ahead of the reader', () => {
  it('keeps what it found while fetching a conversation again', async () => {
    const conversations = conversationStore()
    const first = conversations.get(thread)
    answers[0]([message])
    await first
    conversations.refresh(thread)
    expect(conversations.ready(thread)).toEqual([message])
  })

  it('keeps what it found once outdated, and fetches it again when asked', async () => {
    const conversations = conversationStore()
    const first = conversations.get(thread)
    answers[0]([message])
    await first
    conversations.outdate()
    expect(conversations.ready(thread)).toEqual([message])
    conversations.get(thread)
    expect(answers).toHaveLength(2)
  })
})

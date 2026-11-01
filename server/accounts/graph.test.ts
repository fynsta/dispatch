import { afterEach, describe, expect, it, vi } from 'vitest'
import { GRAPH_SEND_SCOPE, sendMime } from './graph.ts'

const respond = (status, body) => vi.fn(async () => ({ ok: status < 400, status, json: async () => (body === undefined ? Promise.reject(new SyntaxError('no JSON')) : body) }))

afterEach(() => vi.unstubAllGlobals())

describe('sendMime', () => {
  it('posts the message to Graph as base64 MIME with the token', async () => {
    const fetch = respond(202, undefined)
    vi.stubGlobal('fetch', fetch)
    await sendMime('tok', Buffer.from('Subject: Hi\r\n\r\nHello'))
    expect(fetch).toHaveBeenCalledWith('https://graph.microsoft.com/v1.0/me/sendMail', {
      method: 'POST',
      headers: { authorization: 'Bearer tok', 'content-type': 'text/plain' },
      body: Buffer.from('Subject: Hi\r\n\r\nHello').toString('base64'),
    })
  })

  it('says why Microsoft refused the message', async () => {
    vi.stubGlobal('fetch', respond(403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }))
    await expect(sendMime('tok', Buffer.from('x'))).rejects.toThrow('Access is denied.')
  })

  it('gives the status when the refusal has no message', async () => {
    vi.stubGlobal('fetch', respond(500, undefined))
    await expect(sendMime('tok', Buffer.from('x'))).rejects.toThrow('Microsoft refused the message (500).')
    vi.stubGlobal('fetch', respond(413, {}))
    await expect(sendMime('tok', Buffer.from('x'))).rejects.toThrow('Microsoft refused the message (413).')
  })

  it('sends from a shared mailbox as that mailbox, and says in words when Exchange won’t let you', async () => {
    const fetch = respond(202, undefined)
    vi.stubGlobal('fetch', fetch)
    await sendMime('tok', Buffer.from('x'), 'info@company.com')
    expect(fetch.mock.calls[0][0]).toBe('https://graph.microsoft.com/v1.0/users/info@company.com/sendMail')
    vi.stubGlobal('fetch', respond(403, { error: { code: 'ErrorSendAsDenied', message: 'The user account which was used to submit this request does not have the right to send mail on behalf of the specified sending account.' } }))
    await expect(sendMime('tok', Buffer.from('x'), 'info@company.com')).rejects.toMatchObject({
      message: expect.stringContaining('Your organisation hasn’t let you send from info@company.com.'),
      code: 'ErrorSendAsDenied',
    })
  })

  it('asks for the Mail.Send scope', () => {
    expect(GRAPH_SEND_SCOPE).toBe('https://graph.microsoft.com/Mail.Send')
  })
})

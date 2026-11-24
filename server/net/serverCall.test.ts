import { describe, expect, it, vi } from 'vitest'
import { serverCaller } from './serverCall.ts'

describe('serverCaller', () => {
  it('fills the path and query and throws a failed answer with its status', async () => {
    const send = vi.fn(async (url) => new Response(JSON.stringify(url.includes('gone') ? { error: 'Gone.' } : { ok: true }), { status: url.includes('gone') ? 404 : 200 }))
    const call = serverCaller('https://server.example/', 'token', send)
    expect(await call('DELETE /api/jobs/:id', undefined, { params: { id: 'a/b' } })).toEqual({ ok: true })
    expect(await call('GET /api/free', { length: '30', calendar: undefined })).toEqual({ ok: true })
    expect(send.mock.calls.map(([url, init]) => [url, init.method, init.headers['x-dispatch-token']])).toEqual([
      ['https://server.example/api/jobs/a%2Fb', 'DELETE', 'token'],
      ['https://server.example/api/free?length=30', 'GET', 'token'],
    ])
    await expect(call('GET /api/gone')).rejects.toMatchObject({ status: 404, message: 'Gone.' })
  })
})

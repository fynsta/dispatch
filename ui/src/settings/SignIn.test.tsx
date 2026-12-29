import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SignIn } from './SignIn'

const reload = vi.fn()
let refusal: { status: number; error: string } | null
const sent: { key: string; body: unknown }[] = []

beforeEach(() => {
  refusal = null
  sent.length = 0
  reload.mockReset()
  vi.stubGlobal('location', { ...location, reload })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      sent.push({ key: `${init.method} ${url}`, body: init.body && JSON.parse(String(init.body)) })
      return refusal ? new Response(JSON.stringify({ error: refusal.error }), { status: refusal.status }) : new Response('{}')
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

function signInWith(token: string) {
  render(<SignIn />)
  fireEvent.change(screen.getByLabelText('This server’s token'), { target: { value: token } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('SignIn', () => {
  it('signs in with the token and reloads', async () => {
    signInWith(' s3cret ')
    await waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(sent).toEqual([{ key: 'POST /api/sign-in', body: { token: 's3cret' } }])
  })

  it('shows the server’s refusal', async () => {
    refusal = { status: 401, error: 'That isn’t this server’s token.' }
    signInWith('wrong')
    expect(await screen.findByRole('alert')).toHaveTextContent('That isn’t this server’s token.')
    expect(reload).not.toHaveBeenCalled()
    expect(sent.map((s) => s.key)).toEqual(['POST /api/sign-in'])
  })

  it('takes no empty token', () => {
    render(<SignIn />)
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled()
  })
})

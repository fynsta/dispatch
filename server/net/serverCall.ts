import * as v from 'valibot'
import type { Contracts } from '../api/contract.ts'

type Input<T> = T extends { body: infer B } ? B : T extends { query: infer Q } ? Q : never
type Answer<T> = T extends { answer: infer A } ? A : never
type Options = { params?: Record<string, string>; signal?: AbortSignal }

export type Caller<R> = <N extends keyof R & string>(name: N, input?: Input<R[N]>, options?: Options) => Promise<Answer<R[N]>>

type Send = (url: string, init: RequestInit) => Promise<Response>

export function serverCaller<R>(contracts: Contracts, url: string, token: string, send: Send = fetch): Caller<R> {
  return async (name, input, { params = {}, signal } = {}) => {
    const [method, path] = name.split(' ')
    const address = new URL(`${url.replace(/\/+$/, '')}${path.replace(/:(\w+)/g, (_, key: string) => encodeURIComponent(params[key] ?? ''))}`)
    const get = method === 'GET'
    if (get) for (const [key, value] of Object.entries(input ?? {})) if (value !== undefined) address.searchParams.set(key, String(value))
    const response = await send(address.href, {
      method,
      headers: { 'x-dispatch-token': token, ...(!get && input !== undefined && { 'content-type': 'application/json' }) },
      body: get || input === undefined ? undefined : JSON.stringify(input),
      redirect: 'manual',
      signal,
    })
    const answer = await response.json().catch(() => null)
    if (!response.ok) throw Object.assign(new Error(answer?.error ?? ''), { status: response.status, location: response.headers.get('location') })
    return v.parse(contracts[name].answer, answer) as Answer<R[typeof name]>
  }
}

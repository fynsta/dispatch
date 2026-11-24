// Calls to a Dispatch server's API by the route's name ('GET /api/link'), as the `dispatch` command and a Mac linked to
// a server both make them. It imports nothing of the server's, as the command loads it unpacked from the app.

type Input<T> = T extends { body: infer B } ? B : T extends { query: infer Q } ? Q : never
type Answer<T> = T extends { answer: infer A } ? A : never
type Options = { params?: Record<string, string>; signal?: AbortSignal }

/** Calls a route of `R` by its name, with its body or query and the values of its path's `:names`. */
export type Caller<R> = <N extends keyof R & string>(name: N, input?: Input<R[N]>, options?: Options) => Promise<Answer<R[N]>>

type Send = (url: string, init: RequestInit) => Promise<Response>

/**
 * Calls routes of the Dispatch server at `url` with its `token`, through `send` (fetch). A redirect isn't followed, so
 * the token goes nowhere else. A call the server doesn't answer with success throws an error with the `status`, the
 * server's `error` as its message ('' when it gave none), and a redirect's `location`.
 */
export function serverCaller<R>(url: string, token: string, send: Send = fetch): Caller<R> {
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
    return answer
  }
}

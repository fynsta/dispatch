/**
 * The API's route types, defined once for the server and the window. Each area's file in this folder lists its routes
 * by method and path as the server has them ('PATCH /api/tasks/:id'), with the body or query each takes and the answer
 * it returns. The server's route files type `app` as that area's `App`, which checks what they read and return
 * (npm run typecheck); the window calls routes by the same name through `call` (ui/src/api.ts), which checks what it
 * sends and types the response.
 */
import type { Routes as Accounts } from './accounts.js'
import type { Routes as Ai } from './ai.js'
import type { Routes as Calendar } from './calendar.js'
import type { Routes as Compose } from './compose.js'
import type { Routes as Desktop } from './desktop.js'
import type { Routes as Extensions } from './extensions.js'
import type { Routes as Feeds } from './feeds.js'
import type { Routes as Files } from './files.js'
import type { Routes as Later } from './later.js'
import type { Routes as Link } from './link.js'
import type { Routes as Mail } from './mail.js'
import type { Routes as People } from './people.js'
import type { Routes as Session } from './session.js'
import type { Routes as Settings } from './settings.js'
import type { Routes as Tasks } from './tasks.js'
import type { Routes as Trust } from './trust.js'
import type { Routes as Voice } from './voice.js'

/** Every route of the API. */
export type All = Accounts & Ai & Calendar & Compose & Desktop & Extensions & Feeds & Files & Later & Link & Mail & People & Session & Settings & Tasks & Trust & Voice

/**
 * A route: `body` is the JSON posted to it; `query` is a GET's query string, each value a string (other methods take a
 * body, except routes posted as raw bytes such as POST /api/import); `answer` is its JSON response, or `Elsewhere` for
 * a response `call` can't read (a file, a stream); `lines` is the type of each JSON line for routes that stream them
 * (read by `apiStream` and `apiLines`).
 */
export type Route = { body?: unknown; query?: unknown; answer: unknown; lines?: unknown }
/** The answer of a route that isn't JSON (a file or stream); the window fetches it in its own way. */
export type Elsewhere = { elsewhere: true }

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
/** The names of a path's variable parts (':id' and the like). */
export type Names<P> = P extends `${string}:${infer N}/${infer R}` ? N | Names<R> : P extends `${string}:${infer N}` ? N : never
/** A path's variable parts, by name. */
export type Params<P> = { [K in Names<P>]: string }

type PathsOf<R, M extends Method> = { [K in keyof R]: K extends `${M} ${infer P}` ? P : never }[keyof R]
type Of<R, M extends Method, P> = R[`${M} ${P & string}` & keyof R] extends infer T extends Route ? T : never

/** A request as a route's handler sees it. */
export type Req<P, T extends Route> = {
  params: Params<P>
  body: [T] extends [never] ? any : T extends { body: infer B } ? B : Record<string, never>
  query: [T] extends [never] ? any : T extends { query: infer Q } ? Q : Record<string, never>
  [more: string]: any
}
/**
 * What a handler responds with: JSON matching its route's `answer`, or a status of its own (e.g. a refusal); for a route
 * that streams lines, each line through `linesOf(res)` (routes/shared.ts), which takes its type from `__lines` (present
 * for typing only).
 */
export type Res<A, L = never> = {
  json(answer: A extends Elsewhere ? unknown : A): any
  status(code: number): Res<any>
  write(chunk: string | Uint8Array): unknown
  __lines?: L
  [more: string]: any
}
export type Handler<P, T extends Route> = (req: Req<P, T>, res: Res<T['answer'], T extends { lines: infer L } ? L : never>, next: (error?: unknown) => void) => unknown

/** `app` typed for an area's routes: only the routes `R` lists, each with its request and response types. */
export type App<R> = {
  get<P extends PathsOf<R, 'GET'>>(path: P, ...handlers: Handler<P, Of<R, 'GET', P>>[]): void
  post<P extends PathsOf<R, 'POST'>>(path: P, ...handlers: Handler<P, Of<R, 'POST', P>>[]): void
  put<P extends PathsOf<R, 'PUT'>>(path: P, ...handlers: Handler<P, Of<R, 'PUT', P>>[]): void
  patch<P extends PathsOf<R, 'PATCH'>>(path: P, ...handlers: Handler<P, Of<R, 'PATCH', P>>[]): void
  delete<P extends PathsOf<R, 'DELETE'>>(path: P, ...handlers: Handler<P, Of<R, 'DELETE', P>>[]): void
}

/** A route's answer type. */
export type Answer<K extends keyof All> = All[K]['answer']
/** A route's body type. */
export type Body<K extends keyof All> = All[K] extends { body: infer B } ? B : never
/** The routes that stream JSON lines. */
export type Streams = { [K in keyof All]: All[K] extends { lines: unknown } ? K : never }[keyof All]
export type Lines<K extends keyof All> = All[K] extends { lines: infer L } ? L : never
/** The arguments `call` takes after a route's name: the path parameters (if any), then a GET's query or the body. */
export type Args<K extends keyof All> = [...PathOf<K>, ...(K extends `GET ${string}` ? Given<All[K], 'query'> : Given<All[K], 'body'>)]
/** The arguments `urlOf` takes to build a route's URL: the path parameters (if any), then the query. */
export type At<K extends keyof All> = [...PathOf<K>, ...Given<All[K], 'query'>]
type PathOf<K> = Names<K> extends never ? [] : [params: Params<K>]
type Given<T, F extends string> = T extends { [P in F]: infer I } ? (Record<string, never> extends I ? [I?] : [I]) : []

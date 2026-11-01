/**
 * What the API's routes are given and answer, written once, for the server and the window. Each area's file in this folder
 * lists its routes, by method and path as the server has them ('PATCH /api/tasks/:id'), with what each is given in its
 * body or its query and what it answers. The server's route files take `app` as that area's `App`, which checks what
 * they read and answer (npm run typecheck); the window calls them by the same name with
 * `call` (ui/src/api.ts), which checks what it sends and types what comes back.
 */
import type { Routes as Accounts } from './accounts.js'
import type { Routes as Ai } from './ai.js'
import type { Routes as Calendar } from './calendar.js'
import type { Routes as Compose } from './compose.js'
import type { Routes as Desktop } from './desktop.js'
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
export type All = Accounts & Ai & Calendar & Compose & Desktop & Feeds & Files & Later & Link & Mail & People & Session & Settings & Tasks & Trust & Voice

/**
 * A route: `body`, what is posted to it as JSON; `query`, what a GET's address asks, each a string (another method takes
 * a body, but for a route posted as bytes, such as POST /api/import); `answer`, the JSON it
 * answers with, or for one that answers otherwise (a file, a stream), what `call` can't read: `Elsewhere`; `lines`, for
 * one that answers lines of JSON as they come, what each is, as `apiStream` and `apiLines` read them.
 */
export type Route = { body?: unknown; query?: unknown; answer: unknown; lines?: unknown }
/** What a route answers that isn't JSON to read, such as a file or a stream; the window fetches it in its own way. */
export type Elsewhere = { elsewhere: true }

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
/** The names of the parts of a path that vary, ':id' and the like. */
export type Names<P> = P extends `${string}:${infer N}/${infer R}` ? N | Names<R> : P extends `${string}:${infer N}` ? N : never
/** What a path's parts that vary are, by name. */
export type Params<P> = { [K in Names<P>]: string }

type PathsOf<R, M extends Method> = { [K in keyof R]: K extends `${M} ${infer P}` ? P : never }[keyof R]
type Of<R, M extends Method, P> = R[`${M} ${P & string}` & keyof R] extends infer T extends Route ? T : never

/** A request, as a route's handler reads it. */
export type Req<P, T extends Route> = {
  params: Params<P>
  body: [T] extends [never] ? any : T extends { body: infer B } ? B : Record<string, never>
  query: [T] extends [never] ? any : T extends { query: infer Q } ? Q : Record<string, never>
  [more: string]: any
}
/**
 * What a handler answers with: JSON of what its route says, or with a status of its own, as a refusal says; or for a
 * route that answers lines, each line, through `linesOf(res)` (routes/shared.js), which takes their type from `__lines`,
 * there for the types alone.
 */
export type Res<A, L = never> = {
  json(answer: A extends Elsewhere ? unknown : A): any
  status(code: number): Res<any>
  write(chunk: string | Uint8Array): unknown
  __lines?: L
  [more: string]: any
}
export type Handler<P, T extends Route> = (req: Req<P, T>, res: Res<T['answer'], T extends { lines: infer L } ? L : never>, next: (error?: unknown) => void) => unknown

/** `app`, for an area's routes: only the routes `R` lists, each with what it reads and answers. */
export type App<R> = {
  get<P extends PathsOf<R, 'GET'>>(path: P, ...handlers: Handler<P, Of<R, 'GET', P>>[]): void
  post<P extends PathsOf<R, 'POST'>>(path: P, ...handlers: Handler<P, Of<R, 'POST', P>>[]): void
  put<P extends PathsOf<R, 'PUT'>>(path: P, ...handlers: Handler<P, Of<R, 'PUT', P>>[]): void
  patch<P extends PathsOf<R, 'PATCH'>>(path: P, ...handlers: Handler<P, Of<R, 'PATCH', P>>[]): void
  delete<P extends PathsOf<R, 'DELETE'>>(path: P, ...handlers: Handler<P, Of<R, 'DELETE', P>>[]): void
}

/** What a route of the API answers. */
export type Answer<K extends keyof All> = All[K]['answer']
/** What is posted to a route. */
export type Body<K extends keyof All> = All[K] extends { body: infer B } ? B : never
/** The routes that answer lines as they come, and what each line is. */
export type Streams = { [K in keyof All]: All[K] extends { lines: unknown } ? K : never }[keyof All]
export type Lines<K extends keyof All> = All[K] extends { lines: infer L } ? L : never
/** What `call` is given after a route's name: what its path's parts are, if it has some, then a GET's query or its body. */
export type Args<K extends keyof All> = [...PathOf<K>, ...(K extends `GET ${string}` ? Given<All[K], 'query'> : Given<All[K], 'body'>)]
/** What a route's address is made of, as `urlOf` is given it: what its path's parts are, if it has some, then its query. */
export type At<K extends keyof All> = [...PathOf<K>, ...Given<All[K], 'query'>]
type PathOf<K> = Names<K> extends never ? [] : [params: Params<K>]
type Given<T, F extends string> = T extends { [P in F]: infer I } ? (Record<string, never> extends I ? [I?] : [I]) : []

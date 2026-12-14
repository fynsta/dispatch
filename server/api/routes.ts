/**
 * The API's route types, defined once for the server and the window. Each area's file in this folder lists its routes
 * by method and path as the server has them ('PATCH /api/tasks/:id'), with the body or query each takes and the answer
 * it returns. The server's route files register their routes through `serving` (routes/serving.ts), which parses what
 * they are sent and types what they read and return; the window calls routes by the same name through `call`
 * (ui/src/api.ts), which types what it sends and parses the answer.
 */
import { routes as accounts } from './accounts.ts'
import { routes as ai } from './ai.ts'
import { routes as calendar } from './calendar.ts'
import { routes as compose } from './compose.ts'
import { routes as desktop } from './desktop.ts'
import { routes as extensions } from './extensions.ts'
import { routes as feeds } from './feeds.ts'
import { routes as files } from './files.ts'
import { routes as later } from './later.ts'
import { routes as link } from './link.ts'
import { routes as mail } from './mail.ts'
import { routes as people } from './people.ts'
import { routes as session } from './session.ts'
import { routes as settings } from './settings.ts'
import { routes as tasks } from './tasks.ts'
import { routes as trust } from './trust.ts'
import { routes as voice } from './voice.ts'
import type { Called, Contracts, Elsewhere } from './contract.ts'

const all = { ...accounts, ...ai, ...calendar, ...compose, ...desktop, ...extensions, ...feeds, ...files, ...later, ...link, ...mail, ...people, ...session, ...settings, ...tasks, ...trust, ...voice }

/** Every route's contract by name, which `call` parses answers with. */
export const contracts: Contracts = all

/** Every route of the API. */
export type All = Called<typeof all>

type Route = { body?: unknown; query?: unknown; answer: unknown; lines?: unknown }

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
/** The names of a path's variable parts (':id' and the like). */
type Names<P> = P extends `${string}:${infer N}/${infer R}` ? N | Names<R> : P extends `${string}:${infer N}` ? N : never
/** A path's variable parts, by name. */
export type Params<P> = { [K in Names<P>]: string }

type PathsOf<R, M extends Method> = { [K in keyof R]: K extends `${M} ${infer P}` ? P : never }[keyof R]
type Of<R, M extends Method, P> = R[`${M} ${P & string}` & keyof R] extends infer T extends Route ? T : never

/** A request as a route's handler sees it. */
type Req<P, T extends Route> = {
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

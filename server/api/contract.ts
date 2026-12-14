import * as v from 'valibot'

/**
 * A route as its area's table lists it: `body` is the JSON posted to it; `query` is a GET's query string, each value a
 * string; `answer` is its JSON response, or `elsewhere` for a response `call` can't read (a file, a stream); `lines` is
 * each JSON line of a route that streams them.
 */
type Contract = { body?: v.GenericSchema; query?: v.GenericSchema; answer: v.GenericSchema; lines?: v.GenericSchema }
/** An area's routes by method and path as the server has them ('PATCH /api/tasks/:id'). */
export type Contracts = Record<string, Contract>

/** The answer of a route that isn't JSON (a file or stream); the window fetches it in its own way. */
export const elsewhere = v.object({ elsewhere: v.literal(true) })
export type Elsewhere = v.InferOutput<typeof elsewhere>

/** An answer with nothing in it. */
export const nothing = v.object({})

type Received = 'answer' | 'lines'
/** Routes as the window has them: what it sends as written, what it receives as parsed. */
export type Called<R extends Contracts> = { [K in keyof R]: { [F in keyof R[K]]: R[K][F] extends v.GenericSchema ? (F extends Received ? v.InferOutput<R[K][F]> : v.InferInput<R[K][F]>) : never } }
/** Routes as the server has them: what it is sent as parsed, what it answers as written. */
export type Served<R extends Contracts> = { [K in keyof R]: { [F in keyof R[K]]: R[K][F] extends v.GenericSchema ? (F extends Received ? v.InferInput<R[K][F]> : v.InferOutput<R[K][F]>) : never } }

type Fields = v.GenericSchema<object, object>

interface Changed<F> {
  with(change: Partial<F>): this
}

class Plain {}

/**
 * The base of a class that holds a schema's fields and never changes; the class adds what can be asked of the type. A
 * `Base` class gives it what several such types share (its own methods and statics, and `declare`d fields the schema also has).
 */
export const holding = <S extends Fields, B extends new () => object = typeof Plain>(_: S, Base: B = Plain as B) => {
  class Holder extends (Base as new () => object) {
    constructor(fields: object) {
      super()
      Object.assign(this, fields)
    }
    /** Another of its own class, with some fields changed. */
    with(change: object) {
      return new (this.constructor as new (fields: object) => this)({ ...this, ...change })
    }
  }
  return Holder as unknown as Omit<B, 'prototype'> & (new (fields: v.InferOutput<S>) => InstanceType<B> & Changed<v.InferOutput<S>> & Readonly<v.InferOutput<S>>)
}

/** A schema that reads a class's fields and answers with an instance of it; it takes plain fields and instances alike. */
export const made = <S extends Fields, C>(fields: S, Class: new (fields: v.InferOutput<S>) => C) => v.pipe(fields, v.transform((read) => new Class(read)))

/** A value a contract types without checking it: what one Dispatch server stores and hands another whole. */
export const unchecked = <T>() => v.custom<T>(() => true)

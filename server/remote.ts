// Calls between the app's main process and the server, which runs in a process of its own (desktop/server.ts starts it,
// process.js is its side). Each side hands the other an object of values and functions, as startServer's options and its
// answer are: the values go across as they are, and each function as its path, which the other side calls by message
// and is answered, so every function becomes one that returns a promise.

/**
 * `object` as it goes across: its values, and in place of each function `{ fn: path }`, which `functions` maps back to it.
 */
export function described(object: any): { shape: any; functions: Map<string, Function> } {
  const functions: Map<string, Function> = new Map()
  const walk: (value: unknown, path: string) => unknown = (value, path): unknown => {
    if (typeof value === 'function') return functions.set(path, value), { fn: path }
    if (!value || typeof value !== 'object' || ArrayBuffer.isView(value) || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, walk(v, path ? `${path}.${key}` : key)]))
  }
  return { shape: walk(object, ''), functions }
}

/**
 * The object `shape` describes, each `{ fn: path }` a function that has `call(path, args)` call it on the other side.
 */
export function rebuilt(shape: any, call: (path: string, args: any[]) => Promise<any>): any {
  if (!shape || typeof shape !== 'object' || ArrayBuffer.isView(shape) || Array.isArray(shape)) return shape
  if (typeof shape.fn === 'string' && Object.keys(shape).length === 1) return (...args: unknown[]) => call(shape.fn, args)
  return Object.fromEntries(Object.entries(shape).map(([key, v]) => [key, rebuilt(v, call)]))
}

/** Bytes come across as a Uint8Array: as a Buffer again, as Node's own code expects. */
const bytes = (value: unknown) => (value instanceof Uint8Array && !Buffer.isBuffer(value) ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : value)

/**
 * What goes along the line: a call of one of the other end's functions, by `call`, its path, or the answer to call `id`.
 */
export type Message = { id: number; call?: string; args?: unknown[]; value?: unknown; error?: { message: string; code?: string } };

/**
 * One end of the line: `send` posts a message to the other end, and what it posts back goes to `heard`. `functions` are
 * this end's, which the other calls. `call(path, args)` calls one of the other end's.
 */
export function line(send: (message: Message) => void, functions: Map<string, Function>) {
  let next = 0
  const waiting: Map<number, { resolve: (value: unknown) => void; reject: (error: unknown) => void }> = new Map()
  return {
    call(path: string, args: unknown[]) {
      const id = ++next
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject })
        send({ call: path, id, args })
      })
    },
    async heard(message: Message) {
      if (message.call) {
        const { id } = message
        try {
          const fn = functions.get(message.call)
          if (!fn) throw new Error(`Nothing called ${message.call} here.`)
          send({ id, value: await fn(...(message.args ?? []).map(bytes)) })
        } catch (error) {
          const failed = (error as { message?: string, code?: string } | undefined)
          send({ id, error: { message: failed?.message ?? String(error), code: failed?.code } })
        }
        return
      }
      const wait = waiting.get(message.id)
      if (!wait) return
      waiting.delete(message.id)
      if (message.error) wait.reject(Object.assign(new Error(message.error.message), message.error.code ? { code: message.error.code } : {}))
      else wait.resolve(bytes(message.value))
    },
    /**
     * What still waits for an answer fails, as the other end has gone.
     */
    gone(error: unknown) {
      for (const { reject } of waiting.values()) reject(error)
      waiting.clear()
    },
  }
}

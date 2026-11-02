// RPC between the app's main process and the server process (desktop/server.ts starts it, process.ts is its side).
// Each side passes the other an object of values and functions (startServer's options and its return value): values are
// copied, and each function is replaced by its path, which the other side calls by message; every function therefore
// becomes asynchronous.

/** Serializes `object`: values stay, each function becomes `{ fn: path }`, and `functions` maps the paths back to them. */
export function described(object: any): { shape: any; functions: Map<string, Function> } {
  const functions: Map<string, Function> = new Map()
  const walk: (value: unknown, path: string) => unknown = (value, path): unknown => {
    if (typeof value === 'function') return functions.set(path, value), { fn: path }
    if (!value || typeof value !== 'object' || ArrayBuffer.isView(value) || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, walk(child, path ? `${path}.${key}` : key)]))
  }
  return { shape: walk(object, ''), functions }
}

/** Rebuilds the object from its `shape`; each `{ fn: path }` becomes a function that invokes `call(path, args)` on the other side. */
export function rebuilt(shape: any, call: (path: string, args: any[]) => Promise<any>): any {
  if (!shape || typeof shape !== 'object' || ArrayBuffer.isView(shape) || Array.isArray(shape)) return shape
  if (typeof shape.fn === 'string' && Object.keys(shape).length === 1) return (...args: unknown[]) => call(shape.fn, args)
  return Object.fromEntries(Object.entries(shape).map(([key, child]) => [key, rebuilt(child, call)]))
}

/** Bytes arrive as a Uint8Array; convert them back to a Buffer, which Node's APIs expect. */
const bytes = (value: unknown) => (value instanceof Uint8Array && !Buffer.isBuffer(value) ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : value)

/** A message on the line: a call of one of the other end's functions (`call` is its path), or the answer to call `id`. */
export type Message = { id: number; call?: string; args?: unknown[]; value?: unknown; error?: { message: string; code?: string } };

/**
 * One end of the line: `send` posts a message to the other end, and messages from it are passed to `heard`. `functions`
 * are this end's, which the other end calls; `call(path, args)` calls one of the other end's.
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
    /** Rejects every call still awaiting an answer, because the other end has gone. */
    gone(error: unknown) {
      for (const { reject } of waiting.values()) reject(error)
      waiting.clear()
    },
  }
}

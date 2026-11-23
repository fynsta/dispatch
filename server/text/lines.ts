// Text that comes a chunk at a time, read a line at a time: a helper's output, a streamed response, server-sent events.

/**
 * A function to hand a stream's chunks to as they come, which calls `onLine` with each whole line; called without a
 * chunk, at the end, it hands on what is left after the last line break.
 */
export function byLine(onLine: (line: string) => void) {
  const decoder = new TextDecoder()
  let rest = ''
  return (chunk?: Uint8Array | string) => {
    rest += chunk === undefined ? decoder.decode() : typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })
    const lines = rest.split(/\r?\n/)
    rest = chunk === undefined ? '' : (lines.pop() as string)
    lines.forEach(onLine)
  }
}

/** The payloads of the `data:` lines of a server-sent events stream. */
export async function* eventData(body: AsyncIterable<Uint8Array>) {
  const lines: string[] = []
  const take = byLine((line) => lines.push(line))
  for await (const chunk of body) {
    take(chunk)
    for (const line of lines.splice(0)) if (line.startsWith('data:') && line.slice(5).trim()) yield line.slice(5).trim()
  }
}

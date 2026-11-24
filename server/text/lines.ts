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

export async function* eventData(body: AsyncIterable<Uint8Array>) {
  const lines: string[] = []
  const take = byLine((line) => lines.push(line))
  for await (const chunk of body) {
    take(chunk)
    for (const line of lines.splice(0)) if (line.startsWith('data:') && line.slice(5).trim()) yield line.slice(5).trim()
  }
}

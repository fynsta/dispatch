export function groups(text: string): Record<string, string>[] {
  return String(text)
    .replace(/\r\n/g, '\n')
    .replace(/\n[ \t]+/g, ' ')
    .split(/\n\s*\n/)
    .map((block) => Object.fromEntries(block.split('\n').map((line) => line.match(/^([\w-]+):\s*(.*)$/)).filter((m) => m !== null).map(([, k, v]) => [k.toLowerCase(), v.trim()])))
    .filter((g) => Object.keys(g).length)
}

export const valueOf = (field: string | undefined) => String(field ?? '').replace(/^[\w-]+\s*;\s*/, '').trim()

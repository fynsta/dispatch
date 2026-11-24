import { readFileSync } from 'node:fs'

export function request() {
  try {
    const text = readFileSync(0, 'utf8')
    return text ? JSON.parse(text) : {}
  } catch {
    return {}
  }
}

export const answer = (value: unknown): never => (process.stdout.write(JSON.stringify(value)), process.exit(0))

export const refuse = (error: string, code = 'failed'): never => (process.stdout.write(JSON.stringify({ error, code })), process.exit(1))

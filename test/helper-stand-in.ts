// How the stand-ins for Dispatch's helpers (fake-keychain, fake-reminders, fake-spotlight, fake-translate) talk, as the
// helpers do: a request as JSON on stdin, and an answer or a refusal as JSON on stdout.
import { readFileSync } from 'node:fs'

/** The request on stdin, or {} without one. */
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

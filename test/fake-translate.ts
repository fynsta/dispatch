#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'
import { answer, refuse, request } from './helper-stand-in.ts'

type Reply = { when: string; text: string }

export function translateFile(file: string, { languages = ['de', 'en', 'fr', 'ja'], missing = [] as string[], replies = [] as Reply[], cancels = false, wait = 0 } = {}) {
  writeFileSync(file, JSON.stringify({ languages, missing, replies, cancels, wait }, null, 2))
  return file
}

function main() {
  const file = process.env.DISPATCH_FAKE_TRANSLATE as string
  const state = JSON.parse(readFileSync(file, 'utf8'))
  const { languages, missing, replies } = state
  const command = process.argv[2]
  const base = (tag: string) => tag.split('-')[0]
  if (command === 'languages') return answer(languages)
  if (command === 'prepare') {
    if (state.cancels) return refuse('The download was cancelled.', 'cancelled')
    const { from, to } = request()
    writeFileSync(file, JSON.stringify({ ...state, missing: missing.filter((tag: string) => ![from, to].map(base).includes(base(tag))) }, null, 2))
    return answer({ installed: true })
  }
  if (command !== 'translate') return refuse(`Unknown command: ${command}`, 'failed')
  const { texts, from, to } = request()
  if (![from, to].every((tag) => !tag || languages.map(base).includes(base(tag)))) return refuse('This Mac can’t translate it.', 'unsupported')
  if ([from, to].some((tag) => tag && missing.map(base).includes(base(tag)))) return refuse('The language isn’t downloaded.', 'missing')
  const translated = (text: string) => (!text.trim() ? text : ((replies as Reply[]).find((reply) => text.includes(reply.when))?.text ?? `[${to}] ${text}`))
  setTimeout(() => answer({ texts: (texts as string[]).map(translated) }), state.wait ?? 0)
}

if (import.meta.main) main()

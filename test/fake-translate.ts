#!/usr/bin/env node
/*
 * A stand-in for dispatch-translate (native/translate.swift), for tests and demos, which can't count on Apple's languages
 * being downloaded: the same commands, answered from a JSON file that DISPATCH_FAKE_TRANSLATE names,
 * { languages, missing, replies: [{ when, text }], cancels, wait }. `languages` are those it has, `missing` those not downloaded
 * until `prepare` downloads them (or the prompt is cancelled, with `cancels`), and each text is translated as the first reply
 * whose `when` it contains, else marked with the language it goes into, after `wait` ms, as Apple takes a moment.
 *
 * DISPATCH_TRANSLATE_HELPER=test/fake-translate.ts runs it in place of the helper; `translateFile` makes such a file.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { answer, refuse, request } from './helper-stand-in.ts'

type Reply = { when: string; text: string }

/** Writes a file the stand-in answers from. */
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
    // The user agrees to Apple's prompt, unless the file says `cancels`, and the languages are downloaded.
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

if (import.meta.url === pathToFileURL(process.argv[1]).href) main()

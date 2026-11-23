#!/usr/bin/env node
/*
 * A stand-in for dispatch-spotlight (native/spotlight.swift), for tests and demos, which may not put mail into the user's
 * own Spotlight: the same commands, kept in a JSON file that DISPATCH_FAKE_SPOTLIGHT names, { items: { id: item } }.
 * `find` looks in the subjects and the text, as Spotlight would.
 *
 * DISPATCH_SPOTLIGHT_HELPER=test/fake-spotlight.ts runs it in place of the helper.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { answer as said, refuse, request } from './helper-stand-in.ts'

const file = process.env.DISPATCH_FAKE_SPOTLIGHT
const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { items: {} }
const answer = (value) => (writeFileSync(file, JSON.stringify(state, null, 2)), said(value))
const input = request()

switch (process.argv[2]) {
  case 'index':
    for (const item of input.items ?? []) state.items[item.id] = item
    answer({})
    break
  case 'remove':
    for (const id of input.ids ?? []) delete state.items[id]
    answer({})
    break
  case 'forget':
    for (const [id, item] of Object.entries(state.items)) if ((input.domains ?? []).includes(item.domain)) delete state.items[id]
    answer({})
    break
  case 'clear':
    state.items = {}
    answer({})
    break
  case 'find': {
    const query = String(input.query ?? '').toLowerCase()
    answer(Object.values(state.items).filter((item) => `${item.subject}\n${item.text}`.toLowerCase().includes(query)).map((item) => item.id).sort())
    break
  }
  default:
    refuse(`No such command: ${process.argv[2]}`)
}

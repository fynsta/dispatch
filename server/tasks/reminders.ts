import { spawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams, SpawnOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import { repeatOf } from '../calendar/ical.ts'
import { helperPath } from '../platform.ts'
import { t } from '../words.ts'

/*
 * Apple's Reminders on macOS through EventKit. native/reminders.swift is built into the app as dispatch-reminders, and
 * this module runs it once per request. iCloud keeps Reminders out of CalDAV, so EventKit is the only way in. macOS
 * asks the user once whether Dispatch may access them.
 *
 * Implements the same Source shape as gtasks.ts and mstodo.ts, with a stand-in `account` (see sources.ts). Every fetch
 * returns all lists' tasks, except those done more than a month ago, because EventKit has no change feed. EventKit has
 * no steps, so a step becomes a reminder of its own. A task made from mail stores a message://<Message-ID> URL, the
 * form Apple's Mail uses, which opens the mail in Mail on the phone.
 *
 * DISPATCH_REMINDERS_HELPER substitutes another helper, as tests and demos do (test/fake-reminders.ts).
 */

const TIMEOUT = 30_000
const DONE_SHOWN = 30 * 86_400_000

export type RemindersAccount = import('./sources.ts').RemindersAccount
export type ListRow = import('./db.ts').ListRow
export type SourceFields = import('./sources.ts').SourceFields
export type SourceTask = import('./sources.ts').SourceTask
type TaskAccount = import('./sources.ts').TaskAccount
type Reminder = { remote: string; title?: string; notes?: string; due?: string; important?: boolean; done?: string; created?: string; remind?: string; repeat?: string; url?: string }

/** Which task features a Reminders list supports beyond title, notes and done. */
export const KEEPS = { time: true, important: true, steps: false, reminder: true, repeat: true, files: false }

/** Whether Reminders can be used: on macOS with the helper present, or a substitute helper is configured. */
export const available = () => Boolean(process.env.DISPATCH_REMINDERS_HELPER) || (process.platform === 'darwin' && existsSync(helper()))

/** Whether the account is the Reminders stand-in and Reminders is shown. */
export const of = (account: { kind: string; tasks?: boolean } | null) => account?.kind === 'reminders' && account.tasks === true

const helper = () => process.env.DISPATCH_REMINDERS_HELPER || helperPath('dispatch-reminders')

/** Starts the helper for `command`. A TypeScript stand-in runs through Node because Windows can't run a script by its shebang. */
function launch(command: string, options: SpawnOptions) {
  const path = helper()
  if (!path.endsWith('.ts')) return spawn(path, [command], options) as ChildProcessWithoutNullStreams
  // Only tests and demos get here (via DISPATCH_REMINDERS_HELPER); the packaged app runs the compiled helper, so its
  // RunAsNode fuse can stay off (scripts/harden-mac.sh).
  return spawn(process.execPath, [path, command], { ...options, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }) as ChildProcessWithoutNullStreams
}

/** Runs the helper for `command` with `given` on stdin; resolves with its answer or rejects with its error (`reminders: 'access'` when macOS refuses). */
export function run(command: string, given?: unknown): Promise<any> {
  return new Promise((resolve, reject) => {
    let child: ChildProcessWithoutNullStreams
    try {
      child = launch(command, { stdio: ['pipe', 'pipe', 'pipe'], timeout: TIMEOUT })
    } catch (error) {
      return reject(new Error(t('Could not ask Reminders: {error}', { error: (error as Error).message })))
    }
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child.on('error', (error) => reject(new Error(t('Could not ask Reminders: {error}', { error: error.message }))))
    child.on('close', (status) => {
      let answer
      try {
        answer = JSON.parse(out)
      } catch {
        return reject(new Error(status === null ? t('Reminders took too long to answer.') : t('Reminders gave no answer.')))
      }
      if (status === 0) return resolve(answer)
      reject(Object.assign(new Error(answer.error ?? t('Reminders refused.')), { reminders: answer.code ?? 'failed', status: answer.code === 'missing' ? 404 : answer.code === 'access' ? 403 : undefined }))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(given === undefined ? '' : JSON.stringify(given))
  })
}

/** The access macOS has granted: 'full', 'notDetermined', 'denied', 'restricted' or 'writeOnly'. Does not prompt. */
export const status = async () => (await run('status')).access
/** Prompts for access on first use; returns the resulting status. */
export const ask = async () => (await run('access')).access

export async function lists(): Promise<import('./sources.ts').FoundList[]> {
  return (await run('lists')).map((l: any) => ({ remote: l.remote, name: l.name || 'Reminders', color: l.color ?? null, writable: l.writable !== false }))
}

/** Converts a Message-ID to Mail's message:// link and back. messageIdOf also reads mid: URLs (RFC 2392), which CalDAV tasks use. */
export const urlOf = (messageId: string) => `message://${encodeURIComponent(`<${messageId.replace(/^<|>$/g, '')}>`)}`
export function messageIdOf(url: string | null | undefined) {
  const match = String(url ?? '').match(/^(?:message:(?:\/\/)?|mid:)(.+)$/i)
  if (!match) return null
  try {
    return decodeURIComponent(match[1]).replace(/^<|>$/g, '') || null
  } catch {
    return null
  }
}

/** Every reminder in the list that is not done, plus those done in the last month. */
export async function changes(_account: TaskAccount, list: ListRow): Promise<import('./sources.ts').Changes> {
  const found: Reminder[] = await run('reminders', { list: list.remote, since: new Date(Date.now() - DONE_SHOWN).toISOString() })
  return {
    cursor: null,
    all: found.map((reminder) => ({
      remote: reminder.remote,
      parent: null,
      title: reminder.title ?? '',
      notes: reminder.notes ?? '',
      due: reminder.due ?? null,
      important: Boolean(reminder.important),
      done: reminder.done ?? null,
      created: reminder.created ?? new Date().toISOString(),
      remind: reminder.remind ?? null,
      repeat: reminder.repeat ? repeatOf(reminder.repeat) : null,
      messageId: messageIdOf(reminder.url),
    })),
  }
}

function fieldsOf(given: SourceFields) {
  const fields: Record<string, unknown> = {}
  for (const name of ['title', 'notes', 'due', 'important', 'done', 'remind', 'repeat'] as const) if (name in given) fields[name] = given[name]
  if (given.messageId) fields.url = urlOf(given.messageId)
  return fields
}

/** Creates a reminder (a step too, since Reminders has no steps); returns its ID. */
export async function create(_account: TaskAccount, list: ListRow, fields: SourceFields): Promise<string> {
  return (await run('create', { list: list.remote, fields: fieldsOf(fields) })).remote
}

/** A reminder is never under another, so tasks.ts recreates a step that is moved out. */
export const reparents = false

export async function update(_account: TaskAccount, _list: ListRow, task: SourceTask, patch: SourceFields) {
  const fields = fieldsOf(patch)
  if (Object.keys(fields).length) await run('update', { remote: task.remote, patch: fields })
}

export async function remove(_account: TaskAccount, _list: ListRow, task: SourceTask) {
  await run('remove', { remote: task.remote })
}

/** Runs the helper's watch and calls `onChange` when Reminders changes, locally or via iCloud. Returns a function that stops it. */
export function watch(onChange: () => void) {
  let child: ChildProcessWithoutNullStreams
  try {
    child = launch('watch', { stdio: ['pipe', 'pipe', 'ignore'] })
  } catch {
    return () => {}
  }
  child.on('error', () => {})
  let buffer = ''
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop() as string
    if (lines.some((l) => l.trim() === 'changed')) onChange()
  })
  return () => {
    child.stdin.end()
    child.kill()
  }
}

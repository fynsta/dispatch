import { spawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams, SpawnOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import { repeatOf } from '../calendar/ical.ts'
import { helperPath } from '../platform.ts'
import { t } from '../words.ts'

/*
 * Apple's Reminders, on a Mac, through EventKit: native/reminders.swift, built into the app as dispatch-reminders, which
 * this runs for each thing it asks. iCloud keeps Reminders out of CalDAV, so this is the way to them; they are this Mac's
 * copy, which Reminders keeps in step with iCloud and so with the phone. macOS asks the user once whether Dispatch may
 * see them.
 *
 * A source as tasks.js takes it, of the shape of Google's and Microsoft's (see gtasks.js), with `account` the stand-in
 * tasks.js gives Reminders: its lists, and their tasks, all of them each time, as EventKit has no changes to ask for, but
 * those done longer ago than a month. EventKit gives no steps, so a step made here is a reminder of its own. A task made
 * from mail keeps it as the reminder's URL, message:, as Apple's Mail makes it, message://<…>, which opens the mail in Mail on the phone.
 *
 * DISPATCH_REMINDERS_HELPER runs another helper in its place, as tests and demos do (test/fake-reminders.ts).
 */

const TIMEOUT = 30_000
const DONE_SHOWN = 30 * 86_400_000

export type RemindersAccount = import('./sources.ts').RemindersAccount
export type ListRow = import('./db.ts').ListRow
export type SourceFields = import('./sources.ts').SourceFields
export type SourceTask = import('./sources.ts').SourceTask
type TaskAccount = import('./sources.ts').TaskAccount
/** A reminder as the helper gives it. */
type Reminder = { remote: string; title?: string; notes?: string; due?: string; important?: boolean; done?: string; created?: string; remind?: string; repeat?: string; url?: string }

/** What a Reminders list keeps of a task beside its title, notes and whether it is done. */
export const KEEPS = { time: true, important: true, steps: false, reminder: true, repeat: true, files: false }

/** Whether Reminders can be shown here: on a Mac, with the helper there. */
export const available = () => Boolean(process.env.DISPATCH_REMINDERS_HELPER) || (process.platform === 'darwin' && existsSync(helper()))

/**
 * Whether the stand-in account's tasks come from here: Reminders, while shown.
 */
export const of = (account: { kind: string; tasks?: boolean } | null) => account?.kind === 'reminders' && account.tasks === true

const helper = () => process.env.DISPATCH_REMINDERS_HELPER || helperPath('dispatch-reminders')

/**
 * Starts the helper for `command`. A stand-in written in JavaScript runs through Node, as Windows can't run a script by its shebang.
 */
function launch(command: string, options: SpawnOptions) {
  const path = helper()
  if (!path.endsWith('.ts')) return spawn(path, [command], options) as ChildProcessWithoutNullStreams
  // Only tests and demos get here, from the repository, through DISPATCH_REMINDERS_HELPER; the packaged app runs its
  // compiled helper, so its RunAsNode fuse can be off (scripts/harden-mac.sh).
  return spawn(process.execPath, [path, command], { ...options, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }) as ChildProcessWithoutNullStreams
}

/**
 * Runs the helper for `command` with `given` on its stdin; its answer, or its refusal thrown, `access` for one macOS refuses.
 */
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

/** Whether Dispatch may see Reminders: 'full', 'notDetermined', 'denied', 'restricted' or 'writeOnly'. Asks nothing. */
export const status = async () => (await run('status')).access
/** Asks macOS, the first time, whether Dispatch may see Reminders; whether it may, as `status`. */
export const ask = async () => (await run('access')).access

export async function lists(): Promise<import('./sources.ts').FoundList[]> {
  return (await run('lists')).map((l: any) => ({ remote: l.remote, name: l.name || 'Reminders', color: l.color ?? null, writable: l.writable !== false }))
}

/** A Message-ID as Mail's link to it, message:<…>, and back; mid: (RFC 2392) is read too, as CalDAV's tasks have it. */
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

/** Every reminder of a list not done, and those done in the last month. */
export async function changes(_account: TaskAccount, list: ListRow): Promise<import('./sources.ts').Changes> {
  const found: Reminder[] = await run('reminders', { list: list.remote, since: new Date(Date.now() - DONE_SHOWN).toISOString() })
  return {
    cursor: null,
    all: found.map((r) => ({
      remote: r.remote,
      parent: null,
      title: r.title ?? '',
      notes: r.notes ?? '',
      due: r.due ?? null,
      important: Boolean(r.important),
      done: r.done ?? null,
      created: r.created ?? new Date().toISOString(),
      remind: r.remind ?? null,
      repeat: r.repeat ? repeatOf(r.repeat) : null,
      messageId: messageIdOf(r.url),
    })),
  }
}

/** The helper's fields for what a task is given. */
function fieldsOf(given: SourceFields) {
  const fields: Record<string, unknown> = {}
  for (const name of ['title', 'notes', 'due', 'important', 'done', 'remind', 'repeat'] as const) if (name in given) fields[name] = given[name]
  if (given.messageId) fields.url = urlOf(given.messageId)
  return fields
}

/** Makes a reminder; a step is one of its own, as Reminders has no steps to give. Returns its ID. */
export async function create(_account: TaskAccount, list: ListRow, fields: SourceFields): Promise<string> {
  return (await run('create', { list: list.remote, fields: fieldsOf(fields) })).remote
}

/** A reminder is never under another, so a step taken out is made again as it is: tasks.js does that. */
export const reparents = false

export async function update(_account: TaskAccount, _list: ListRow, task: SourceTask, patch: SourceFields) {
  const fields = fieldsOf(patch)
  if (Object.keys(fields).length) await run('update', { remote: task.remote, patch: fields })
}

export async function remove(_account: TaskAccount, _list: ListRow, task: SourceTask) {
  await run('remove', { remote: task.remote })
}

/**
 * Runs the helper's watch, which says when Reminders changes, here or from iCloud; `onChange` is called then. Returns a
 * function that stops it.
 */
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

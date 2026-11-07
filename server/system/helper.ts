import { spawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams, SpawnOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import { helperPath } from '../platform.ts'

/*
 * The Mac's own services that Dispatch reaches through a helper of its own in `native/` (Reminders, the Keychain,
 * Spotlight, translating): one command a run, its input as JSON on stdin and its answer as JSON on stdout; a refusal is
 * { error, code } and exit status 1. An environment variable names a stand-in for tests and demos, or 'none' for no helper.
 */

/** What a helper's failures say, in the user's words, naming the service. */
export type HelperWords = { unreachable: (error: string) => string; slow: string; silent: string; refused: string }

export function helper(name: string, variable: string, words: () => HelperWords, timeout: number) {
  const path = () => process.env[variable] || helperPath(name)

  /** Whether the helper is here: on a Mac with it installed, or a stand-in is set. */
  const available = () => (process.env[variable] ? process.env[variable] !== 'none' : process.platform === 'darwin' && existsSync(path()))

  /** Starts the helper with `args`, its command first. A TypeScript stand-in runs through Node because Windows can't run a script by its shebang. */
  function launch(args: string[], options: SpawnOptions) {
    const at = path()
    if (!at.endsWith('.ts')) return spawn(at, args, options) as ChildProcessWithoutNullStreams
    // Only tests and demos get here; the packaged app runs the compiled helper, so its RunAsNode fuse can stay off
    // (scripts/harden-mac.sh).
    return spawn(process.execPath, [at, ...args], { ...options, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }) as ChildProcessWithoutNullStreams
  }

  /** Runs the helper for `command` with `given` on stdin, for at most `wait` ms; resolves with its answer or rejects with its error and `code`. */
  function run(command: string, given?: unknown, wait = timeout): Promise<any> {
    return new Promise((resolve, reject) => {
      let child: ChildProcessWithoutNullStreams
      try {
        child = launch([command], { stdio: ['pipe', 'pipe', 'pipe'], timeout: wait })
      } catch (error) {
        return reject(new Error(words().unreachable((error as Error).message)))
      }
      let out = ''
      child.stdout.on('data', (chunk) => (out += chunk))
      child.on('error', (error) => reject(new Error(words().unreachable(error.message))))
      child.on('close', (status) => {
        let answer
        try {
          answer = JSON.parse(out)
        } catch {
          return reject(new Error(status === null ? words().slow : words().silent))
        }
        if (status === 0) return resolve(answer)
        reject(Object.assign(new Error(answer.error ?? words().refused), { code: answer.code ?? 'failed' }))
      })
      child.stdin.on('error', () => {})
      child.stdin.end(given === undefined ? '' : JSON.stringify(given))
    })
  }

  return { available, launch, run }
}

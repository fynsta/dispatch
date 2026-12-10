import { spawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams, SpawnOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import { helperPath } from '../platform.ts'
import { after, type Loop } from '../scheduler.ts'
import { byLine } from '../text/lines.ts'

export type HelperWords = { unreachable: (error: string) => string; slow: string; silent: string }

type Asking = { silence?: number; signal?: AbortSignal }
type Refusal = { error: string; code?: string }

const isRefusal = (line: any): line is Refusal => typeof line?.error === 'string'

export function jsonLines(onLine: (line: any) => void) {
  return byLine((line) => {
    if (!line.trim()) return
    let parsed
    try {
      parsed = JSON.parse(line)
    } catch {
      return
    }
    onLine(parsed)
  })
}

function stopWhenQuiet(child: ChildProcessWithoutNullStreams, silence: number) {
  let timer: Loop
  const heard = () => (timer?.stop(), (timer = after(silence, () => child.kill())))
  heard()
  return { heard, stop: () => timer.stop() }
}

export function helper(name: string, variable: string, words: () => HelperWords, longestSilence: number) {
  const path = () => process.env[variable] || helperPath(name)

  const available = () => (process.env[variable] ? process.env[variable] !== 'none' : process.platform === 'darwin' && existsSync(path()))

  function launch(args: string[], options: SpawnOptions) {
    const at = path()
    // Windows can't run a script by its shebang.
    if (!at.endsWith('.ts')) return spawn(at, args, options) as ChildProcessWithoutNullStreams
    return spawn(process.execPath, [at, ...args], { ...options, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }) as ChildProcessWithoutNullStreams
  }

  function stream(command: string, given: unknown, onLine: (line: any) => void, { silence = longestSilence, signal }: Asking = {}): Promise<void> {
    return new Promise((resolve, reject) => {
      let child: ChildProcessWithoutNullStreams
      try {
        child = launch([command], { stdio: ['pipe', 'pipe', 'pipe'], signal })
      } catch (error) {
        return reject(new Error(words().unreachable((error as Error).message)))
      }
      const quiet = stopWhenQuiet(child, silence)
      let refusal: Refusal | undefined
      const read = jsonLines((line) => (isRefusal(line) ? (refusal = line) : onLine(line)))
      child.stdout.on('data', (chunk) => (quiet.heard(), read(chunk)))
      child.on('error', (error) => (quiet.stop(), reject(new Error(words().unreachable(error.message)))))
      child.on('close', (status) => {
        quiet.stop()
        read()
        if (status === null) reject(new Error(words().slow))
        else if (status === 0) resolve()
        else reject(refusal ? Object.assign(new Error(refusal.error), { code: refusal.code ?? 'failed' }) : new Error(words().silent))
      })
      child.stdin.on('error', () => {})
      child.stdin.end(given === undefined ? '' : JSON.stringify(given))
    })
  }

  async function run(command: string, given?: unknown, asking?: Asking): Promise<any> {
    let answer
    await stream(command, given, (line) => (answer = line), asking)
    if (answer === undefined) throw new Error(words().silent)
    return answer
  }

  return { available, launch, run, stream }
}

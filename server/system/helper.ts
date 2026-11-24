import { spawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams, SpawnOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import { helperPath } from '../platform.ts'

export type HelperWords = { unreachable: (error: string) => string; slow: string; silent: string; refused: string }

export function helper(name: string, variable: string, words: () => HelperWords, timeout: number) {
  const path = () => process.env[variable] || helperPath(name)

  const available = () => (process.env[variable] ? process.env[variable] !== 'none' : process.platform === 'darwin' && existsSync(path()))

  function launch(args: string[], options: SpawnOptions) {
    const at = path()
    // Windows can't run a script by its shebang.
    if (!at.endsWith('.ts')) return spawn(at, args, options) as ChildProcessWithoutNullStreams
    return spawn(process.execPath, [at, ...args], { ...options, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }) as ChildProcessWithoutNullStreams
  }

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

import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { t } from '../server/text/words.ts'

export type Runs = { script: string | null; app: string[] }

const MARK = "Dispatch's command line"
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

export function shim({ script, app }: Runs, system: NodeJS.Platform) {
  if (system === 'win32') {
    return [
      '@echo off',
      `rem ${MARK}, from Help > Install Command Line Tool.`,
      'where node >nul 2>nul || (echo dispatch needs Node, from https://nodejs.org 1>&2 & exit /b 3)',
      `node "${script}" %*`,
      '',
    ].join('\r\n')
  }
  return [
    '#!/bin/sh',
    `# ${MARK}, from Help → Install Command Line Tool.`,
    ...(script ? [`if [ -f ${quoted(script)} ] && command -v node >/dev/null 2>&1; then exec node ${quoted(script)} "$@"; fi`] : []),
    `exec ${app.map(quoted).join(' ')} --cli "$@"`,
    '',
  ].join('\n')
}

const writable = (dir: string) => {
  try {
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

const foldersOf = (home: string, system: NodeJS.Platform, env: NodeJS.ProcessEnv) =>
  system === 'win32' ? [join(env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Microsoft', 'WindowsApps')] : [join(home, '.local', 'bin'), '/usr/local/bin']

export function installCli(runs: Runs, { home, path = '', system = process.platform, env = process.env, folders = foldersOf(home, system, env) }: { home: string; path?: string; system?: NodeJS.Platform; env?: NodeJS.ProcessEnv; folders?: string[] }) {
  const normalized = (p: string) => (system === 'win32' ? resolve(p).toLowerCase() : resolve(p))
  const pathFolders = path.split(system === 'win32' ? ';' : delimiter).filter(Boolean).map(normalized)
  const usable = folders.filter((dir) => writable(dir))
  const dir = usable.find((d) => pathFolders.includes(normalized(d))) ?? usable[0] ?? folders[0]
  mkdirSync(dir, { recursive: true })
  const file = join(dir, system === 'win32' ? 'dispatch.cmd' : 'dispatch')
  if (existsSync(file) && !readFileSync(file, 'utf8').includes(MARK)) throw new Error(t('{file} already exists. Remove it, then try again.', { file }))
  writeFileSync(file, shim(runs, system))
  if (system !== 'win32') chmodSync(file, 0o755)
  return { file, dir, onPath: pathFolders.includes(normalized(dir)) }
}

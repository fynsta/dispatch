import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { t } from '../server/text/words.ts'

/*
 * Installs the `dispatch` command (server/cli.ts) as a shell script in a folder on the user's PATH. The script uses
 * Node when it can run TypeScript, else on a Mac or Linux the app itself (`Dispatch --cli`), which starts slower.
 * Windows supports Node only, because a GUI app there cannot write to the terminal that started it.
 */

/** What runs the command: `script` is server/cli.ts outside the asar for Node (null when there is none); `app` is the executable and its arguments before --cli. */
export type Runs = { script: string | null; app: string[] }

const MARK = "Dispatch's command line"
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

/** The launcher script text for `system`'s shell. */
export function shim({ script, app }: Runs, system: NodeJS.Platform) {
  const typescript = 'process.exit(process.features.typescript ? 0 : 1)'
  if (system === 'win32') {
    return [
      '@echo off',
      `rem ${MARK}, from Help > Install Command Line Tool.`,
      `node -e "${typescript}" 2>nul || (echo dispatch needs Node 22.18 or newer, from https://nodejs.org 1>&2 & exit /b 3)`,
      `node "${script}" %*`,
      '',
    ].join('\r\n')
  }
  return [
    '#!/bin/sh',
    `# ${MARK}, from Help → Install Command Line Tool.`,
    ...(script ? [`if [ -f ${quoted(script)} ] && node -e '${typescript}' 2>/dev/null; then exec node ${quoted(script)} "$@"; fi`] : []),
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

/** Candidate install folders that need no sudo, in order of preference; on Windows the WindowsApps folder, which is on every user's PATH. */
const foldersOf = (home: string, system: NodeJS.Platform, env: NodeJS.ProcessEnv) =>
  system === 'win32' ? [join(env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Microsoft', 'WindowsApps')] : [join(home, '.local', 'bin'), '/usr/local/bin']

/**
 * Writes the `shim` script into a writable folder: one already on the PATH if possible, else the first candidate
 * (created if needed). Returns the file, its folder and whether the folder is on the PATH. Throws rather than
 * overwrite a file of the same name that Dispatch didn't write.
 */
export function installCli(runs: Runs, { home, path = '', system = process.platform, env = process.env, folders = foldersOf(home, system, env) }: { home: string; path?: string; system?: NodeJS.Platform; env?: NodeJS.ProcessEnv; folders?: string[] }) {
  const normalized = (p: string) => (system === 'win32' ? resolve(p).toLowerCase() : resolve(p))
  const pathFolders = path.split(system === 'win32' ? ';' : delimiter).filter(Boolean).map(normalized)
  const usable = folders.filter((dir) => writable(dir))
  const dir = usable.find((d) => pathFolders.includes(normalized(d))) ?? usable[0] ?? folders[0]
  mkdirSync(dir, { recursive: true })
  const file = join(dir, system === 'win32' ? 'dispatch.cmd' : 'dispatch')
  if (existsSync(file) && !readFileSync(file, 'utf8').includes(MARK)) throw new Error(t('{file} is there already, and not from Dispatch, so it was left alone.', { file }))
  writeFileSync(file, shim(runs, system))
  if (system !== 'win32') chmodSync(file, 0o755)
  return { file, dir, onPath: pathFolders.includes(normalized(dir)) }
}

import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installCli, shim } from './cli.ts'
import { forget, tell } from './connections.ts'

const unix = process.platform !== 'win32'
const script = fileURLToPath(new URL('../server/cli.ts', import.meta.url))
let dir: string
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'dispatch-cli-install-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('telling what runs beside the app where the server is', () => {
  it('writes the address and secret for this user alone, and removes them as its own', () => {
    tell(dir, 'cli.json', 'http://127.0.0.1:4517/?token=abc', 'token', 'abc')
    expect(JSON.parse(readFileSync(join(dir, 'cli.json'), 'utf8'))).toMatchObject({ url: 'http://127.0.0.1:4517', token: 'abc' })
    if (unix) expect(statSync(join(dir, 'cli.json')).mode & 0o777).toBe(0o600)
    forget(dir, 'cli.json', 'token', 'another')
    expect(readFileSync(join(dir, 'cli.json'), 'utf8')).toContain('abc')
    forget(dir, 'cli.json', 'token', 'abc')
    expect(() => statSync(join(dir, 'cli.json'))).toThrow()
  })
})

describe.runIf(unix)('the installed command', () => {
  const run = (file: string, args: string[], PATH = process.env.PATH) => execFileSync('/bin/sh', [file, ...args], { env: { ...process.env, PATH }, encoding: 'utf8' })

  it('runs server/cli.ts with Node, and with the app where Node is missing', () => {
    const file = join(dir, 'dispatch')
    writeFileSync(file, shim({ script, app: ['/bin/echo', 'it’s the app'] }, 'darwin'))
    expect(run(file, ['--help'])).toMatch(/^Usage: dispatch/)
    expect(run(file, ['unread', '--json'], '/usr/bin:/bin')).toBe('it’s the app --cli unread --json\n')
  })

  it('runs the app where the script is not beside it, as in the Mac’s build', () => {
    const file = join(dir, 'dispatch')
    writeFileSync(file, shim({ script: join(dir, 'app.asar.unpacked', 'server', 'cli.ts'), app: ['/bin/echo', 'it’s the app'] }, 'darwin'))
    expect(run(file, ['--help'])).toBe('it’s the app --cli --help\n')
  })

  it('runs an AppImage itself, which keeps no script to run', () => {
    const text = shim({ script: null, app: ['/home/me/Dispatch.AppImage'] }, 'linux')
    expect(text).not.toContain('node')
    expect(text).toContain(`exec '/home/me/Dispatch.AppImage' --cli "$@"`)
  })
})

describe('what the installers unpack beside the asar', () => {
  it('is all server/cli.ts needs for Node to run it there', () => {
    const root = dirname(dirname(script))
    const unpacked: string[] = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).build.asarUnpack
    for (const file of unpacked) cpSync(join(root, file), join(dir, file))
    expect(execFileSync(process.execPath, [join(dir, 'server', 'cli.ts'), '--help'], { encoding: 'utf8' })).toMatch(/^Usage: dispatch/)
  })
})

describe('installing the command', () => {
  const runs = { script: '/Applications/Dispatch.app/Contents/Resources/app/server/cli.ts', app: ['/Applications/Dispatch.app/Contents/MacOS/Dispatch'] }

  it('makes the first folder where none can be written, and says it is not on the PATH', () => {
    const mine = join(dir, '.local', 'bin')
    const { file, onPath } = installCli(runs, { home: dir, path: '/usr/bin', system: 'darwin', folders: [mine, join(dir, 'locked', 'bin')] })
    expect(file).toBe(join(mine, 'dispatch'))
    expect(readFileSync(file, 'utf8')).toBe(shim(runs, 'darwin'))
    if (unix) expect(statSync(file).mode & 0o111).toBeTruthy()
    expect(onPath).toBe(false)
  })

  it.runIf(unix)('prefers a folder on the PATH, and writes over its own', () => {
    const [mine, shared] = [join(dir, 'mine'), join(dir, 'shared')]
    mkdirSync(mine)
    mkdirSync(shared)
    const options = { home: dir, path: `/usr/bin:${shared}`, system: 'darwin' as const, folders: [mine, shared] }
    expect(installCli(runs, options)).toEqual({ file: join(shared, 'dispatch'), dir: shared, onPath: true })
    installCli({ ...runs, script: '/elsewhere/cli.ts' }, options)
    expect(readFileSync(join(shared, 'dispatch'), 'utf8')).toContain('/elsewhere/cli.ts')
  })

  it('leaves a file Dispatch didn’t write alone', () => {
    const mine = join(dir, 'bin')
    mkdirSync(mine)
    writeFileSync(join(mine, 'dispatch'), 'mine')
    expect(() => installCli(runs, { home: dir, system: 'darwin', folders: [mine] })).toThrow('not from Dispatch')
    expect(readFileSync(join(mine, 'dispatch'), 'utf8')).toBe('mine')
  })

  it('puts a .cmd in WindowsApps on Windows, which runs the script with Node, or says it needs it', () => {
    const local = join(dir, 'Local')
    const apps = join(local, 'Microsoft', 'WindowsApps')
    const script = 'C:\\Program Files\\Dispatch\\resources\\app.asar.unpacked\\server\\cli.ts'
    const { file, onPath } = installCli({ script, app: [] }, { home: dir, path: `C:\\Windows;${apps.toUpperCase()}`, system: 'win32', env: { LOCALAPPDATA: local } })
    expect(file).toBe(join(apps, 'dispatch.cmd'))
    expect(dirname(file)).toBe(apps)
    // Windows' paths are the same in any case.
    expect(onPath).toBe(true)
    const text = readFileSync(file, 'utf8')
    expect(text).toContain(`node "${script}" %*`)
    expect(text).toContain('exit /b 3')
  })
})

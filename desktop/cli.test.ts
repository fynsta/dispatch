import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { forgetCli, installCli, tellCli } from './cli.ts'

let dir: string
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'dispatch-cli-install-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('telling the command line where the server is', () => {
  it('writes the address and token for this user alone, and removes them as its own', () => {
    tellCli(dir, 'http://127.0.0.1:4517/?token=abc', 'abc')
    expect(JSON.parse(readFileSync(join(dir, 'cli.json'), 'utf8'))).toMatchObject({ url: 'http://127.0.0.1:4517', token: 'abc' })
    expect(lstatSync(join(dir, 'cli.json')).mode & 0o777).toBe(0o600)
    forgetCli(dir, 'another')
    expect(() => lstatSync(join(dir, 'cli.json'))).not.toThrow()
    forgetCli(dir, 'abc')
    expect(() => lstatSync(join(dir, 'cli.json'))).toThrow()
  })
})

describe('installing the command', () => {
  const source = '/Applications/Dispatch.app/Contents/Resources/app/server/cli.ts'

  it('makes ~/.local/bin if no folder can be written, and says it is not on the PATH', () => {
    const mine = join(dir, '.local', 'bin')
    const { link, onPath } = installCli(source, { home: dir, path: '/usr/bin', folders: [mine, join(dir, 'locked', 'bin')] })
    expect(link).toBe(join(mine, 'dispatch'))
    expect(readlinkSync(link)).toBe(source)
    expect(onPath).toBe(false)
  })

  it('prefers a folder on the PATH, and links again over its own link', () => {
    const [mine, shared] = [join(dir, 'mine'), join(dir, 'shared')]
    mkdirSync(mine)
    mkdirSync(shared)
    const options = { home: dir, path: `/usr/bin:${shared}`, folders: [mine, shared] }
    expect(installCli(source, options)).toEqual({ link: join(shared, 'dispatch'), dir: shared, onPath: true })
    expect(installCli('/elsewhere/cli.ts', options).link).toBe(join(shared, 'dispatch'))
    expect(readlinkSync(join(shared, 'dispatch'))).toBe('/elsewhere/cli.ts')
  })

  it('leaves a file that is not a link alone', () => {
    const mine = join(dir, 'bin')
    mkdirSync(mine)
    writeFileSync(join(mine, 'dispatch'), 'mine')
    expect(() => installCli(source, { home: dir, folders: [mine] })).toThrow('is not a link')
    expect(readFileSync(join(mine, 'dispatch'), 'utf8')).toBe('mine')
  })
})

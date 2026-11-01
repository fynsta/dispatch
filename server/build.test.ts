import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { builtFrom, describeBuild } from './build.ts'

const made = []
afterEach(() => made.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))
const folder = () => (made.push(mkdtempSync(join(tmpdir(), 'dispatch-build-'))), made.at(-1))

/** A checkout with one commit of the UI and a README. */
function checkout() {
  const dir = folder()
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: dir, encoding: 'utf8' }).trim()
  git('init', '-q')
  mkdirSync(join(dir, 'ui'))
  writeFileSync(join(dir, 'ui', 'App.tsx'), 'one')
  writeFileSync(join(dir, 'README.md'), 'one')
  git('add', '.')
  git('commit', '-q', '-m', 'one')
  return { dir, head: git('rev-parse', '--short=7', 'HEAD') }
}

describe('describeBuild', () => {
  it('is the commit checked out', () => {
    const { dir, head } = checkout()
    expect(describeBuild(dir)).toEqual({ commit: head, changed: false })
  })

  it('says so where what is built has changed since', () => {
    const { dir, head } = checkout()
    writeFileSync(join(dir, 'ui', 'App.tsx'), 'two')
    expect(describeBuild(dir)).toEqual({ commit: head, changed: true })
  })

  it('leaves out changes to what isn’t built', () => {
    const { dir } = checkout()
    writeFileSync(join(dir, 'README.md'), 'two')
    expect(describeBuild(dir).changed).toBe(false)
  })

  it('is null outside a git checkout', () => {
    expect(describeBuild(folder())).toBeNull()
  })
})

describe('builtFrom', () => {
  it('is the commit build.json names, with +changes where there were some', () => {
    const file = join(folder(), 'build.json')
    writeFileSync(file, JSON.stringify({ commit: '3d3e8e5', changed: false }))
    expect(builtFrom(file)).toBe('3d3e8e5')
    writeFileSync(file, JSON.stringify({ commit: '3d3e8e5', changed: true }))
    expect(builtFrom(file)).toBe('3d3e8e5+changes')
  })

  it('is null without build.json', () => {
    expect(builtFrom(join(folder(), 'build.json'))).toBeNull()
  })
})

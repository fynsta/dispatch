import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const args = process.argv.slice(2)
const vitest = join(createRequire(import.meta.url).resolve('vitest/package.json'), '..', 'vitest.mjs')
const run = () =>
  new Promise((done) => spawn(process.execPath, [vitest, 'run', '--project', 'server', '--project', 'ui', ...args], { stdio: 'inherit' }).on('exit', (code, signal) => done(signal ? 1 : (code ?? 1))))

const everything = !process.env.CI && !args.some((a) => !a.startsWith('-'))
const lock = join(tmpdir(), 'dispatch-tests.lock')
const alive = (pid) => {
  try {
    return process.kill(pid, 0)
  } catch (e) {
    return e.code === 'EPERM'
  }
}

async function take() {
  for (let told = false; ; told = true) {
    try {
      mkdirSync(lock)
      writeFileSync(join(lock, 'pid'), String(process.pid))
      return
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
    const holder = Number(readFileSync(join(lock, 'pid'), 'utf8').trim() || 0)
    if (holder && !alive(holder)) rmSync(lock, { recursive: true, force: true })
    else if (!told) console.log(`Another full test run is going (pid ${holder || '?'}); waiting for it so neither starves.`)
    await new Promise((r) => setTimeout(r, 2000))
  }
}
const release = () => rmSync(lock, { recursive: true, force: true })

if (everything) {
  await take()
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => (release(), process.exit(1)))
}
const code = await run()
if (everything) release()
process.exit(code)

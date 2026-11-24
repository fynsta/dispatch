import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const BUILT = ['ui', 'server', 'main.ts', 'package.json', 'package-lock.json', 'vite.config.ts']

export function describeBuild(dir = process.cwd()) {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    return { commit: git('rev-parse', '--short=7', 'HEAD'), changed: git('status', '--porcelain', '--', ...BUILT) !== '' }
  } catch {
    return null
  }
}

export function builtFrom(file = new URL('../dist/ui/build.json', import.meta.url)) {
  try {
    const { commit, changed } = JSON.parse(readFileSync(file, 'utf8'))
    return changed ? `${commit}+changes` : commit
  } catch {
    return null
  }
}

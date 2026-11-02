/*
 * Records which commit a build was made from, so the log says which build ran. `vite build` writes build.json beside the
 * UI (vite.config.ts) in every build (app, installers, Docker image); the log reads it on opening.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

/** Paths that go into a build: uncommitted changes to any of them mean the build differs from its commit. */
const BUILT = ['ui', 'server', 'main.ts', 'package.json', 'package-lock.json', 'vite.config.ts']

/** The commit checked out in `dir` and whether the built paths have uncommitted changes; null outside a git checkout. */
export function describeBuild(dir = process.cwd()) {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    return { commit: git('rev-parse', '--short=7', 'HEAD'), changed: git('status', '--porcelain', '--', ...BUILT) !== '' }
  } catch {
    return null
  }
}

/** The commit this build was made from, `3d3e8e5` or `3d3e8e5+changes`; null when build.json is missing. */
export function builtFrom(file = new URL('../dist/ui/build.json', import.meta.url)) {
  try {
    const { commit, changed } = JSON.parse(readFileSync(file, 'utf8'))
    return changed ? `${commit}+changes` : commit
  } catch {
    return null
  }
}

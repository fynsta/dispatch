/*
 * Which commit a build of Dispatch was made from, so its log says which build ran: `vite build` writes it beside the UI
 * as build.json (vite.config.ts), which every build carries, the app's, the installers' and the Docker image's, and the
 * log reads it when it opens (log.js).
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

/** What goes into a build: a change to any of it, not yet committed, makes the build more than its commit. */
const BUILT = ['ui', 'server', 'main.ts', 'package.json', 'package-lock.json', 'vite.config.ts']

/** The commit checked out in `dir`, and whether what is built from it has changed since; null outside a git checkout. */
export function describeBuild(dir = process.cwd()) {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    return { commit: git('rev-parse', '--short=7', 'HEAD'), changed: git('status', '--porcelain', '--', ...BUILT) !== '' }
  } catch {
    return null
  }
}

/** The commit this build was made from, as the log shows it, `3d3e8e5` or `3d3e8e5+changes`; null where it wasn't written. */
export function builtFrom(file = new URL('../dist/ui/build.json', import.meta.url)) {
  try {
    const { commit, changed } = JSON.parse(readFileSync(file, 'utf8'))
    return changed ? `${commit}+changes` : commit
  } catch {
    return null
  }
}

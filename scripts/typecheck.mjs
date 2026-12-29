import { spawn } from 'node:child_process'

const CHECKS = [
  ['node_modules/typescript/bin/tsc', '-p', 'ui'],
  ['node_modules/typescript/bin/tsc', '-p', '.'],
  ['scripts/checks/test-imports.mjs'],
  ['scripts/checks/imports.mjs', 'window'],
  ['scripts/checks/imports.mjs', 'cycles'],
  ['scripts/checks/imports.mjs', 'layers'],
  ['scripts/checks/effects.mjs'],
  ['scripts/checks/timers.mjs'],
]

const passes = (args) => new Promise((done) => spawn(process.execPath, args, { stdio: 'inherit' }).on('exit', (code) => done(code === 0)))

const passed = await Promise.all(CHECKS.map(passes))
process.exit(passed.every(Boolean) ? 0 : 1)

import { takeTurn } from '../tools/turn.mjs'
import type { TestProject } from 'vitest/node'

export default function ({ vitest }: TestProject) {
  const allUnitTests = !vitest.filenamePattern?.length && vitest.projects.some((p) => p.name !== 'servers')
  if (!vitest.config.watch) return takeTurn({ long: allUnitTests })
}

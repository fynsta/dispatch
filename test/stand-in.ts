import { vi } from 'vitest'

/**
 * Has some of a module's exports do what `stubs` say, after `vi.mock(path, { spy: true })` made every export a spy
 * that still runs the real thing: `standIn(reading, { event: () => state.event })`. The rest keep running for real.
 */
export function standIn<M extends object>(module: M, stubs: { [K in keyof M]?: M[K] extends (...args: any[]) => any ? (...args: Parameters<M[K]>) => unknown : never }) {
  for (const [name, stub] of Object.entries(stubs)) vi.mocked(module[name as keyof M] as (...args: unknown[]) => unknown).mockImplementation(stub as (...args: unknown[]) => unknown)
}

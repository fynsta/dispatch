import { vi } from 'vitest'

export function standIn<M extends object>(module: M, stubs: { [K in keyof M]?: M[K] extends (...args: any[]) => any ? (...args: Parameters<M[K]>) => unknown : never }) {
  for (const [name, stub] of Object.entries(stubs)) vi.mocked(module[name as keyof M] as (...args: unknown[]) => unknown).mockImplementation(stub as (...args: unknown[]) => unknown)
}

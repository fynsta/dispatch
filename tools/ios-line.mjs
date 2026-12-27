import { rolldown } from 'rolldown'

export const BUNDLE = 'ios/readLine.bundle.js'

export async function bundled() {
  const build = await rolldown({ input: 'ios/readLine.ts', platform: 'neutral', treeshake: { propertyReadSideEffects: false }, experimental: { attachDebugInfo: 'none' } })
  const { output } = await build.generate({ format: 'iife', name: 'dispatchLine' })
  await build.close()
  return output[0].code
}

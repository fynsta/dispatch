import { rolldown } from 'rolldown'
import { namesIn } from '../server/text/dateNames.ts'
import { TIME_WORDS } from '../server/text/vocabulary.ts'

export const BUNDLE = 'ios/readLine.bundle.js'

const namesOf = (language) => ({ weekday: [...namesIn(language, 'weekday')], month: [...namesIn(language, 'month')] })

const writtenNames = {
  name: 'written-names',
  load: {
    filter: { id: /[\\/]server[\\/]text[\\/]dateNames\.ts$/ },
    handler() {
      const names = Object.fromEntries(Object.keys(TIME_WORDS).map((language) => [language, namesOf(language)]))
      return `const NAMES = ${JSON.stringify(names)}\nexport const namesIn = (language, kind) => new Map(NAMES[language][kind])`
    },
  },
}

export async function bundled() {
  const build = await rolldown({
    input: 'ios/readLine.ts',
    platform: 'neutral',
    plugins: [writtenNames],
    treeshake: { propertyReadSideEffects: false },
    experimental: { attachDebugInfo: 'none' },
  })
  const { output } = await build.generate({ format: 'iife', name: 'dispatchLine' })
  await build.close()
  return output[0].code
}

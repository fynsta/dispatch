export type Search = { term: string; titles: string[] }
export const BEGUN = 'begun'
export type SearchMessage = typeof BEGUN | number[]

const LONGEST_TITLE = 300

export function patternOf(term: string) {
  try {
    return new RegExp(term, 'iu')
  } catch {
    return null
  }
}

export function matchingTitles({ term, titles }: Search) {
  const pattern = patternOf(term)
  return pattern ? [...titles.keys()].filter((at) => pattern.test(titles[at].slice(0, LONGEST_TITLE))) : []
}

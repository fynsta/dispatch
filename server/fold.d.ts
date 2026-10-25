/** Text as it is matched: without case, accents or ligatures, ß as ss, æ as ae, ø as o. */
export function fold(text: string | null | undefined): string
/** `fold` and, for a place in the folded text, the place in the original it came from. */
export function foldMap(text: string): { text: string; from: (start: number, end: number) => [number, number] }
/** What to look for to find a query, folded: itself, and as typed with ae, oe and ue for ä, ö and ü. */
export function variants(query: string): string[]
/** Whether `text` has `query` in it, as matching sees them. */
export function has(text: string | null | undefined, query: string): boolean

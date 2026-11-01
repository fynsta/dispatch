/** The sounds notifications can make beside the system's own. */
export const TONES: { id: string; name: string; file: string }[]
/** The file of a tone by its ID; undefined for the system's sound, or one no longer made. */
export function toneFile(id: string | null | undefined): string | undefined

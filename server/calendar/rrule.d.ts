/** A rule's parts by name, in the order it has them, names and values in capitals, `RRULE:` before it left out. */
export function ruleParts(value: string | null | undefined): Record<string, string>
/** A rule's parts written as its value, in their order. */
export function ruleOfParts(parts: Record<string, string | number>): string

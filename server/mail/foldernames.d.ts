/** Whether Delete takes mail in the folder with this role away for good rather than to Trash: Trash's and Spam's. */
export function deletesForGood(role: string | null | undefined): boolean
/** Gmail's longest label, in characters, with the labels it is in. */
export const GMAIL_LONGEST: number
/** Gmail's folders of its own, such as [Gmail]/Important, and [Gmail] they are in: no labels to put on mail. */
export const GMAIL_OWN: RegExp
/** A name as typed, as the server gets it: a tab is a space, and spaces at either end go. */
export function cleaned(name: string | null | undefined): string
/** Why a folder by this name would be refused, in English with its placeholders' values; null if it would not. */
export function refusal(folder: {
  kind: string
  list: { path: string }[]
  delimiter: string | null
  name: string
  parent?: string | null
  itself?: string | null
}): { text: string; values?: Record<string, string | number> } | null

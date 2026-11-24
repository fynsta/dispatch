/** The composer's row for the field labelled `name`: To, Cc, Bcc, Subject. */
export const fieldRow = (name: string) => [...document.querySelectorAll('.composer .field')].find((f) => f.querySelector('span')?.textContent === name)

/** The recipients in the composer's To, Cc or Bcc, written as a line again from their chips and what is typed after them. */
export function recipientsIn(name: string) {
  const row = fieldRow(name)
  const chips = [...(row?.querySelectorAll('.recipient') ?? [])].map((chip) => {
    const shown = chip.querySelector('.recipient-name')?.textContent ?? ''
    const address = chip.getAttribute('title') ?? ''
    return shown === address ? address : `${shown} <${address}>`
  })
  return [...chips, row?.querySelector('input')?.value].filter(Boolean).join(', ')
}

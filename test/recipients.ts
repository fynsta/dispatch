/** The recipients in the composer's To, Cc or Bcc, written as a line again from their chips and what is typed after them. */
export function recipientsIn(name: string) {
  const row = [...document.querySelectorAll('.composer .field')].find((f) => f.querySelector('span')?.textContent === name)
  const chips = [...(row?.querySelectorAll('.recipient') ?? [])].map((chip) => {
    const shown = chip.querySelector('.recipient-name')?.textContent ?? ''
    const address = chip.getAttribute('title') ?? ''
    return shown === address ? address : `${shown} <${address}>`
  })
  return [...chips, row?.querySelector('input')?.value].filter(Boolean).join(', ')
}

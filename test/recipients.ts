export const fieldRow = (name: string) => [...document.querySelectorAll('.composer .field')].find((f) => f.querySelector('span')?.textContent === name)

export function recipientsIn(name: string) {
  const row = fieldRow(name)
  const chips = [...(row?.querySelectorAll('.recipient') ?? [])].map((chip) => {
    const shown = chip.querySelector('.recipient-name')?.textContent ?? ''
    const address = chip.getAttribute('title') ?? ''
    return shown === address ? address : `${shown} <${address}>`
  })
  return [...chips, row?.querySelector('input')?.value].filter(Boolean).join(', ')
}

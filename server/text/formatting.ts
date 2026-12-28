// Google Docs wraps what it copies in a <b> it sets to normal weight.
const emphasis = (tags: string[], property: string, shows: RegExp, hides: RegExp) => ({
  tags,
  property,
  isShown: (tag: string, style: string) => shows.test(style.trim()) || (tags.includes(tag.toLowerCase()) && !hides.test(style.trim())),
})

export type Emphasis = ReturnType<typeof emphasis>

export const BOLD = emphasis(['b', 'strong'], 'font-weight', /^(bold|bolder|[6-9]00)$/i, /^(normal|lighter|[1-5]00)$/i)
export const ITALIC = emphasis(['i', 'em'], 'font-style', /^(italic|oblique)$/i, /^normal$/i)
export const UNDERLINED = emphasis(['u'], 'text-decoration', /\bunderline\b/i, /^none\b/i)

export const styleOf = (element: Element, property: string) => element.getAttribute('style')?.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'i'))?.[1].trim() ?? ''

export type Align = 'center' | 'right'

export function alignOf(element: Element): Align | null {
  const align = (styleOf(element, 'text-align') || element.getAttribute('align') || '').toLowerCase()
  return align === 'center' || align === 'right' ? align : null
}

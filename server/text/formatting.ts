// Google Docs wraps what it copies in a <b> it sets to normal weight.
export const isBold = (tag: string, weight = '') =>
  /^(bold|bolder|[6-9]00)$/i.test(weight.trim()) || (/^(b|strong)$/i.test(tag) && !/^(normal|lighter|[1-5]00)$/i.test(weight.trim()))

export const isUnderlined = (tag: string, decoration = '') => /\bunderline\b/i.test(decoration) || (/^u$/i.test(tag) && !/^none\b/i.test(decoration.trim()))

export const styleOf = (element: Element, property: string) => element.getAttribute('style')?.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'i'))?.[1].trim() ?? ''

export type Align = 'center' | 'right'

export function alignOf(element: Element): Align | null {
  const align = (styleOf(element, 'text-align') || element.getAttribute('align') || '').toLowerCase()
  return align === 'center' || align === 'right' ? align : null
}

export const isItalic = (tag: string, style = '') => /^(italic|oblique)$/i.test(style.trim()) || (/^(i|em)$/i.test(tag) && !/^normal$/i.test(style.trim()))

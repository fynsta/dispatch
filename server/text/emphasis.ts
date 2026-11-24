// Google Docs wraps what it copies in a <b> it sets to normal weight.
export const isBold = (tag: string, weight = '') =>
  /^(bold|bolder|[6-9]00)$/i.test(weight.trim()) || (/^(b|strong)$/i.test(tag) && !/^(normal|lighter|[1-5]00)$/i.test(weight.trim()))

export const isItalic = (tag: string, style = '') => /^(italic|oblique)$/i.test(style.trim()) || (/^(i|em)$/i.test(tag) && !/^normal$/i.test(style.trim()))

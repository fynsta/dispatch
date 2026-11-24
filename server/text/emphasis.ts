/** Whether HTML's element makes its text bold, by its tag and its font-weight; Google Docs wraps what it copies in a <b> it sets normal. */
export const isBold = (tag: string, weight = '') =>
  /^(bold|bolder|[6-9]00)$/i.test(weight.trim()) || (/^(b|strong)$/i.test(tag) && !/^(normal|lighter|[1-5]00)$/i.test(weight.trim()))

/** Whether HTML's element makes its text italic, by its tag and its font-style. */
export const isItalic = (tag: string, style = '') => /^(italic|oblique)$/i.test(style.trim()) || (/^(i|em)$/i.test(tag) && !/^normal$/i.test(style.trim()))

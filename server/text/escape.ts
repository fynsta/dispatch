/** Escapes text for use in an HTML element or quoted attribute (also valid in XML). */
export const escapeHtml = (text: unknown): string => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

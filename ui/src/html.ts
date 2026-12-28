export function textOfHtml(html: string): string {
  if (!html) return ''
  const broken = html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|blockquote|h\d)>/gi, '\n')
  return new DOMParser().parseFromString(broken, 'text/html').body.textContent ?? ''
}

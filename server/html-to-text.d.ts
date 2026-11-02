// Minimal typings for html-to-text, which ships none: only `convert`.
declare module 'html-to-text' {
  export function convert(html: string, options?: Record<string, unknown>): string
}

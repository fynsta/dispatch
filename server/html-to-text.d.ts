// html-to-text comes without types: only what Dispatch uses, which is its convert.
declare module 'html-to-text' {
  export function convert(html: string, options?: Record<string, unknown>): string
}

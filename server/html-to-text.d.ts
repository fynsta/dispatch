declare module 'html-to-text' {
  export function compile(options?: Record<string, unknown>): (html: string) => string
  export function convert(html: string, options?: Record<string, unknown>): string
}

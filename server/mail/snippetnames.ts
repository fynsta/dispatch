export const snippetName = (name: unknown) => String(name ?? '').trim().replace(/^;+/, '').replace(/\s+/g, '-')

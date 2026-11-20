/** A snippet's or template's name as typed after `;` in the composer: one word, without the leading `;`. */
export const snippetName = (name: unknown) => String(name ?? '').trim().replace(/^;+/, '').replace(/\s+/g, '-')

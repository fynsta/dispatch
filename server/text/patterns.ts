/** Characters that show nothing: zero-width spaces and joiners, direction marks, soft hyphens and the byte order mark. */
export const INVISIBLE = /[͏­​-‏⁠﻿]/g

/** `text` as a regular expression matches it, its special characters escaped. */
export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** An alternation of `names` as written, longest first, so "mon" doesn't take the start of "montag". */
export const anyOf = (names: Iterable<string>) => [...names].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')

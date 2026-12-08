export const IGNORABLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu

export const INVISIBLE = /[͏­​-‏⁠﻿]/g

export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const anyOf = (names: Iterable<string>) => [...names].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')

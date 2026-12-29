import { createContext, useContext } from 'react'
import type { Desktop } from '../../server/api/desktop.ts'

export const NO_ABILITIES: Desktop = { quickLook: false, mailApp: null, login: null, print: false, pdf: false, windows: false, open: false, keyring: true, tab: false }

export const Abilities = createContext(NO_ABILITIES)

export const useAbilities = () => useContext(Abilities)

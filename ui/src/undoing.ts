import { t } from './i18n'

export type Undoing = {
  undoable: <T>(change: Promise<T>, putBack: (changed: T) => Promise<unknown>, typedIn?: Element | null) => Promise<T>
  cannotUndo: <T>(change: Promise<T>) => Promise<T>
}

export const refuseUndo = () => Promise.reject(new Error(t('That can’t be undone.')))

export const before = <T extends object, K extends keyof T>(was: T, change: { [key in K]?: unknown }) =>
  Object.fromEntries((Object.keys(change) as K[]).map((key) => [key, was[key]])) as Partial<Pick<T, K>>

import { shown } from '../keys'

/** A key or keys as this system names them: ⌘K on a Mac, Ctrl+K elsewhere. */
export const Kbd = ({ keys }: { keys: string }) => <kbd>{shown(keys)}</kbd>

import { shown } from '../keys'

export const Kbd = ({ keys }: { keys: string }) => <kbd>{shown(keys)}</kbd>

import { keyName } from '../keys'

export const Kbd = ({ keys }: { keys: string }) => <kbd>{keyName(keys)}</kbd>

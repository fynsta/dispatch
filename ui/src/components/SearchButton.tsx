import { Search } from 'lucide-react'
import { titled } from '../keys'
import { Kbd } from './Kbd'

export function SearchButton({ label, keys, onOpen }: { label: string; keys?: string; onOpen: () => void }) {
  return (
    <button className="text-frame window-bar-search" title={titled(label, keys)} onClick={onOpen}>
      <Search size={15} />
      <span className="window-bar-search-label">{label}</span>
      {keys && <Kbd keys={keys} />}
    </button>
  )
}

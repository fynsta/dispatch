import { Hash, Mails, Plus, SquarePen } from 'lucide-react'
import { displayName, type Person } from '../api'
import { Avatar } from '../components/Avatar'
import { t, tn } from '../i18n'
import { shown as keyShown, useKey } from '../keys'

// The people listed by name; the rest are counted.
const LISTED = 12

/** People's panel while several people are picked: who they are, and what can be done with all of them at once. */
export function PeoplePicked({ people, onWrite, onAddToGroup, onNewGroup, onSearch, onClear }: {
  people: Person[]
  onWrite: () => void
  onAddToGroup: () => void
  onNewGroup: () => void
  onSearch: () => void
  onClear: () => void
}) {
  const key = useKey()
  const kbd = (id: string) => key(id) && <kbd>{key(id)}</kbd>
  return (
    <aside className="person always people-picked" aria-label={tn(people.length, '{n} person picked', '{n} people picked')}>
      <h2>{tn(people.length, '{n} person', '{n} people')}</h2>
      <ul className="people-picked-list">
        {people.slice(0, LISTED).map((p) => (
          <li key={p.address}>
            <Avatar person={p} small />
            <span>{displayName(p)}</span>
            <span className="muted">{p.address?.split('@')[1]}</span>
          </li>
        ))}
        {people.length > LISTED && <li className="muted small">{t('and {n} more', { n: people.length - LISTED })}</li>}
      </ul>
      <div className="people-picked-actions">
        <button className="write" onClick={onWrite}>
          <SquarePen size={15} /> {t('Write to all {n}', { n: people.length })}
          {kbd('people-new')}
        </button>
        <button onClick={onAddToGroup}>
          <Hash size={15} /> {t('Add to group…')}
          {kbd('people-group')}
        </button>
        <button onClick={onNewGroup}>
          <Plus size={15} /> {t('New group of them')}
        </button>
        <button onClick={onSearch}>
          <Mails size={15} /> {t('All mail with them')}
          {kbd('people-open')}
        </button>
      </div>
      <button className="link people-picked-clear" onClick={onClear}>
        {t('Clear')} <kbd>{keyShown('Esc')}</kbd>
      </button>
    </aside>
  )
}

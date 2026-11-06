import { useState } from 'react'
import { t, tn } from '../i18n'
import { trackersBy, type Tracker } from './images'

/**
 * The blocked trackers in a message's strip: `count`, which names their companies when pointed at and opens `below`,
 * the list of who would have counted the open and from which host.
 */
export function useTrackers(trackers: Tracker[]) {
  const [open, setOpen] = useState(false)
  const companies = trackersBy(trackers)
  if (!companies.length) return null
  const count = (
    <button className="trackers" aria-expanded={open} title={companies.map(({ by }) => by).join(', ')} onClick={() => setOpen(!open)}>
      {tn(companies.length, '{n} tracker blocked', '{n} trackers blocked')}
    </button>
  )
  const below = open && (
    <div className="trackers-list">
      <p>{t('Hidden images that tell the sender when you open a mail. These were never loaded, even with images shown.')}</p>
      <ul>
        {companies.map(({ by, hosts }) => (
          <li key={by}>
            <b>{by}</b>
            {hosts.filter((host) => host !== by).map((host) => (
              <span key={host}>{host}</span>
            ))}
          </li>
        ))}
      </ul>
    </div>
  )
  return { count, below }
}

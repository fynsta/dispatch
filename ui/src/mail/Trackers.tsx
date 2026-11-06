import { ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { t, tn } from '../i18n'
import { trackersBy, type Tracker } from './images'

/**
 * The blocked trackers at a mail's corner: a shield, which names their companies when pointed at and
 * opens the list of who would have counted the open and from which host.
 */
export function Trackers({ trackers }: { trackers: Tracker[] }) {
  const [open, setOpen] = useState(false)
  const companies = trackersBy(trackers)
  if (!companies.length) return null
  return (
    <div className="trackers-corner">
      <button
        className="trackers"
        aria-expanded={open}
        aria-label={tn(companies.length, '{n} tracker blocked', '{n} trackers blocked')}
        title={companies.map(({ by }) => by).join(', ')}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => open && e.key === 'Escape' && (e.stopPropagation(), setOpen(false))}
      >
        <ShieldCheck size={14} />
      </button>
      {open && <TrackerList companies={companies} />}
    </div>
  )
}

function TrackerList({ companies }: { companies: ReturnType<typeof trackersBy> }) {
  return (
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
}

import { ChevronDown } from 'lucide-react'
import { t } from '../i18n'
import { below, useContextMenu } from '../components/ContextMenu'
import { phrase } from '../../../server/text/i18n.ts'
import { SCOPE_LABELS, SCOPES } from './results'
import type { SearchOrder, SearchScope } from '../../../server/api/settings.js'

const ORDERS: Record<SearchOrder, string> = { best: phrase('Best match'), newest: phrase('Newest'), oldest: phrase('Oldest') }

/** Over a search's results: a chip for each kind found, with how many, which shows only that kind; and their order. */
export function ResultsHead({ scope, counts, more, onScope, order, onOrder }: { scope: SearchScope; counts: Record<SearchScope, number>; more: boolean; onScope: (scope: SearchScope) => void; order: SearchOrder; onOrder: (order: SearchOrder) => void }) {
  const { openAt, menu } = useContextMenu()
  return (
    <div className="results-head" role="toolbar" aria-label={t('Results')}>
      {SCOPES.filter((s) => s === 'all' || s === scope || counts[s] > 0).map((s) => (
        <button key={s} className="results-chip" aria-pressed={s === scope} onClick={() => onScope(s)}>
          <b>{counts[s]}{more && (s === 'all' || s === 'mail') ? '+' : ''}</b> {t(SCOPE_LABELS[s])}
        </button>
      ))}
      <button
        className="results-order"
        aria-haspopup="menu"
        onClick={(e) => {
          const { x, y } = below(e.currentTarget)
          openAt(x, y, (Object.keys(ORDERS) as SearchOrder[]).map((o) => ({ id: `order-${o}`, label: t(ORDERS[o]), group: '', checked: o === order, run: () => onOrder(o) })))
        }}
      >
        {t(ORDERS[order])}
        <ChevronDown size={14} aria-hidden />
      </button>
      {menu}
    </div>
  )
}

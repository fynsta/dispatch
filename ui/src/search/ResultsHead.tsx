import { t } from '../i18n'
import { ChoiceMenu } from '../components/Controls'
import { phrase } from '../../../server/text/i18n.ts'
import { SCOPE_LABELS, SCOPES } from './results'
import type { SearchOrder } from '../../../server/api/mail.ts'
import type { SearchScope } from '../../../server/api/settings.ts'

const ORDERS: [SearchOrder, string][] = [
  ['best', phrase('Best match')],
  ['newest', phrase('Newest')],
  ['oldest', phrase('Oldest')],
  ['largest', phrase('Largest')],
]

export function ResultsHead({ scope, counts, more, onScope, order, onOrder }: { scope: SearchScope; counts: Record<SearchScope, number>; more: boolean; onScope: (scope: SearchScope) => void; order: SearchOrder; onOrder: (order: SearchOrder) => void }) {
  return (
    <div className="results-head" role="toolbar" aria-label={t('Results')}>
      {SCOPES.filter((s) => s === 'all' || s === scope || counts[s] > 0).map((s) => (
        <button key={s} className="results-chip" aria-pressed={s === scope} onClick={() => onScope(s)}>
          <b>{counts[s]}{more && (s === 'all' || s === 'mail') ? '+' : ''}</b> {t(SCOPE_LABELS[s])}
        </button>
      ))}
      <ChoiceMenu className="results-order" value={order} options={ORDERS.map(([o, label]) => [o, t(label)])} onChange={onOrder} />
    </div>
  )
}

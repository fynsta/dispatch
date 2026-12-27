import { t, tn } from '../i18n'
import { Choice } from '../components/Controls'

const GAPS = [0, 5, 10, 15, 30]

export function GapChoice({ gap, onChange }: { gap: number; onChange: (gap: number) => void }) {
  return <Choice label={t('Kept free before and after')} value={gap} options={GAPS.map((n) => [n, n ? tn(n, '{n} minute', '{n} minutes') : t('None')])} onChange={onChange} />
}

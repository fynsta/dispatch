import { Reply, SpellCheck2, UserMinus, UsersRound } from 'lucide-react'
import { t, tn, tx } from '../i18n'
import type { Nudge } from './nudges'

/** The key that does what a nudge offers, while it is asked. */
export const nudgeKey = (nudge: Nudge) => (nudge.about === 'typo' ? 'U' : 'R')

type Props = {
  nudge: Nudge
  /** Whether the message goes now or at a time still to be picked. */
  then: 'send' | 'later'
  onFix: () => void
  onAnyway: () => void
}

/** The question the composer asks before a reply reaches more people than it should, in the place of the other asks. */
export function NudgeAsk({ nudge, then, onFix, onAnyway }: Props) {
  const key = nudgeKey(nudge)
  const [Icon, label, line] =
    nudge.about === 'many'
      ? [UsersRound, t('Reply to sender only'), t('This reply goes to {count} people.', { count: nudge.count })]
      : nudge.about === 'list'
        ? [Reply, t('Reply to sender only'), t('This reply goes to everyone on {list}.', { list: nudge.name })]
        : nudge.about === 'typo'
          ? [SpellCheck2, t('Use {address}', { address: nudge.suggestion }), t('Did you mean {address}?', { address: nudge.suggestion })]
          : [UserMinus, tn(nudge.addresses.length, 'Remove it', 'Remove them'), tn(nudge.addresses.length, '{addresses} isn’t in this thread, and isn’t at your organisation.', '{addresses} aren’t in this thread, and aren’t at your organisation.', { addresses: nudge.addresses.join(', ') })]
  return (
    <div key={nudge.about} className="ask" role="alertdialog" aria-label={t('Check the recipients')}>
      <Icon size={15} />
      <span>{line}</span>
      <span className="ask-actions">
        <span className="muted small">{tx('{key} to keep writing', { key: <kbd key="key">Esc</kbd> })}</span>
        <button className="ghost" onClick={onFix}>
          <Icon size={15} /> {label} <kbd>{key}</kbd>
        </button>
        <button className="primary" autoFocus onClick={onAnyway}>
          {then === 'send' ? t('Send anyway') : t('Send later anyway')} <kbd>↵</kbd>
        </button>
      </span>
    </div>
  )
}

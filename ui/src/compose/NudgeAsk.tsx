import { Reply, SpellCheck2, UserMinus, UsersRound } from 'lucide-react'
import { t, tn } from '../i18n'
import { AskBar } from './AskBar'
import type { Nudge } from './nudges'

/** The key that does what a nudge offers, while it is asked. */
export const nudgeKey = (nudge: Nudge) => (nudge.about === 'typo' ? 'U' : 'R')

type Props = {
  nudge: Nudge
  then: 'send' | 'later'
  /** What puts it right, where there is something to offer. */
  onFix?: () => void
  onAnyway: () => void
}

/** The question the composer asks before a message reaches more people than it should, or someone it wasn't meant for. */
export function NudgeAsk({ nudge, then, onFix, onAnyway }: Props) {
  const [Icon, fix, text] =
    nudge.about === 'many'
      ? [UsersRound, t('Reply to sender only'), t('This reply goes to {count} people.', { count: nudge.count })]
      : nudge.about === 'list'
        ? [Reply, t('Reply to sender only'), t('This reply goes to everyone on {list}.', { list: nudge.name })]
        : nudge.about === 'typo'
          ? [SpellCheck2, t('Use {address}', { address: nudge.suggestion }), t('Did you mean {address} rather than {typed}?', { address: nudge.suggestion, typed: nudge.typed })]
          : [UserMinus, tn(nudge.addresses.length, 'Remove it', 'Remove them'), tn(nudge.addresses.length, '{addresses} isn’t in this thread, and isn’t at your organisation.', '{addresses} aren’t in this thread, and aren’t at your organisation.', { addresses: nudge.addresses.join(', ') })]
  return (
    <AskBar label={t('Check the recipients')} icon={<Icon size={15} />} text={text} then={then} onAnyway={onAnyway}>
      {onFix && (
        <button className="ghost" onClick={onFix}>
          <Icon size={15} /> {fix} <kbd>{nudgeKey(nudge)}</kbd>
        </button>
      )}
    </AskBar>
  )
}

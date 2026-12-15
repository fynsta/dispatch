import { AtSign, Reply, SpellCheck2, UserMinus, UsersRound } from 'lucide-react'
import { listed, t, tn } from '../i18n'
import type { AskRow } from './AskBar'
import type { Nudge } from './nudges'

const FIX_KEYS: Partial<Record<Nudge['about'], string>> = { typo: 'U', from: 'F' }

export const nudgeKey = (nudge: Nudge) => FIX_KEYS[nudge.about] ?? 'R'

export function nudgeAsk(nudge: Nudge, onFix: (() => void) | undefined): AskRow {
  const [Icon, fix, text] =
    nudge.about === 'many'
      ? [UsersRound, t('Reply to sender only'), t('This reply goes to {count} people.', { count: nudge.count })]
      : nudge.about === 'list'
        ? [Reply, t('Reply to sender only'), t('This reply goes to everyone on {list}.', { list: nudge.name })]
        : nudge.about === 'typo'
          ? [SpellCheck2, t('Use {address}', { address: nudge.suggestion }), t('Did you mean {address} rather than {typed}?', { address: nudge.suggestion, typed: nudge.typed })]
          : nudge.about === 'from'
            ? [AtSign, t('Send from {address}', { address: nudge.usual }), t('You’ve never used {address} with {people}.', { address: nudge.sending, people: listed(nudge.people) })]
            : [UserMinus, tn(nudge.addresses.length, 'Remove it', 'Remove them'), tn(nudge.addresses.length, '{addresses} isn’t in this conversation, and isn’t at your organization.', '{addresses} aren’t in this conversation, and aren’t at your organization.', { addresses: listed(nudge.addresses) })]
  return {
    label: nudge.about === 'from' ? t('Check the sender') : t('Check the recipients'),
    icon: <Icon size={15} />,
    text,
    fixes: onFix && (
      <button className="ghost" onClick={onFix}>
        <Icon size={15} /> {fix} <kbd>{nudgeKey(nudge)}</kbd>
      </button>
    ),
  }
}

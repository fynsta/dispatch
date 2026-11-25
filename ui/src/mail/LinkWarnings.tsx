import { ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { Ask } from '../components/Confirm'
import { browse } from '../browser'
import { t } from '../i18n'
import { LinkAddress } from './LinkTip'
import type { Props } from './Reader'
import { standingWarnings } from '../../../server/trust/warnings.ts'
import type { Message } from '../../../server/api/mail.js'

type Asking = { url: string; reasons: string[]; says?: string; onOpen?: () => void }

export function useLinkWarnings(
  message: Message | null,
  { dismissed, trustedSenders, onDismiss }: { dismissed: string[]; trustedSenders: string[]; onDismiss: Props['onDismiss'] },
) {
  const [asking, setAsking] = useState<Asking | null>(null)
  const [dismissing, setDismissing] = useState(false)
  const from = message?.from.address?.toLowerCase() ?? ''
  const senderTrusted = Boolean(from) && trustedSenders.includes(from)
  const dismissedHere = Boolean(message?.messageId && dismissed.includes(message.messageId))
  const { hints, deceptive } = message
    ? standingWarnings(
        { messageId: message.messageId, sender: from, hints: message.hints ?? [], whenTrusted: message.whenTrusted ?? [], deceptive: message.deceptive ?? [] },
        { dismissedWarnings: dismissed, trustedSenders },
      )
    : { hints: [], deceptive: [] }
  const unsafeLinks = (message?.unsafeLinks ?? []).filter((link) => link.expires > Date.now())
  const shownUnsafeLinks = dismissedHere ? [] : unsafeLinks
  const reputationReason = (link: (typeof unsafeLinks)[number]) => t('{source} lists {url} as a phishing link.', { source: link.source, url: link.url })

  function askFirst(url: string, onOpen?: () => void) {
    if (!message || !/^https?:/i.test(url)) return false
    const deceptiveLink = deceptive.find((d) => sameUrl(d.href, url))
    const listed = unsafeLinks.filter((link) => sameUrl(link.href, url)).map(reputationReason)
    const reasons = [...listed, ...(deceptiveLink ? [t('The link says {says}, but goes to {goes}.', { says: deceptiveLink.says, goes: deceptiveLink.goes })] : []), ...hints]
    if (!reasons.length) return false
    setAsking({ url, reasons, says: deceptiveLink?.says, onOpen })
    return true
  }

  const reasons = [...new Set([...shownUnsafeLinks.map(reputationReason), ...hints, ...deceptive.map((d) => t('A link says {says}, but goes to {goes}.', { says: d.says, goes: d.goes }))])]
  const dismissible = Boolean(onDismiss && message?.messageId)
  const note = (
    <>
      {reasons.length > 0 && (
        <div className="caution" role="note" aria-label={t('Reasons to be careful')}>
          <ShieldAlert size={15} className="caution-icon" />
          <div>
            {reasons.map((reason) => (
              <p key={reason}>{reason}</p>
            ))}
          </div>
          {dismissible && (
            <button className="link caution-dismiss" onClick={() => setDismissing(true)}>
              {t('Dismiss')}
            </button>
          )}
        </div>
      )}
      {dismissing && dismissible && (
        <DismissAsk
          sender={senderTrusted || unsafeLinks.length ? '' : from}
          listed={unsafeLinks.length > 0}
          onMessage={() => onDismiss!({ messageId: message!.messageId! })}
          onSender={() => onDismiss!({ sender: from })}
          onClose={() => setDismissing(false)}
        />
      )}
    </>
  )
  return { note, askFirst, asking: asking && <LinkAsk {...asking} onClose={() => setAsking(null)} /> }
}

function sameUrl(a: string, b: string) {
  try {
    return new URL(a).href === new URL(b).href
  } catch {
    return a === b
  }
}

function DismissAsk({ sender, listed, onMessage, onSender, onClose }: { sender: string; listed: boolean; onMessage: () => void; onSender: () => void; onClose: () => void }) {
  return (
    <Ask
      className="confirm-alarm"
      icon={<ShieldAlert size={20} />}
      title={t('Dismiss this warning for good?')}
      detail={
        listed
          ? t('Hide this note for this message. Listed links will still ask before opening.')
          : sender
            ? t('Only if you know who sent it. Trusting {sender} hides the warnings on all their mail.', { sender })
            : t('Only if you know who sent it. The warning won’t show again, and the message’s links will open without asking.')
      }
      answers={[
        { label: t('This message only'), danger: true, run: onMessage },
        ...(sender ? [{ label: t('Always trust {sender}', { sender }), danger: true, run: onSender }] : []),
        { label: t('Keep warning') },
      ]}
      onClose={onClose}
    />
  )
}

function LinkAsk({ url, reasons, says, onOpen, onClose }: Asking & { onClose: () => void }) {
  const open = () => (onOpen ? onOpen() : browse(url))
  const shownSite = says ? [{ label: t('Open {site}', { site: says }), run: () => browse(`https://${says}/`) }] : []
  const answers = [...shownSite, { label: t('Open anyway'), danger: true, run: open }, { label: t('Don’t open') }]
  return (
    <Ask className="confirm-alarm link-ask" icon={<ShieldAlert size={20} />} title={t('Open this link?')} answers={answers} onClose={onClose}>
      <p className="link-goes">{t('It goes to')}</p>
      <LinkAddress url={url} className="link-where" />
      <div className="link-why">
        {reasons.map((reason) => (
          <p key={reason}>{reason}</p>
        ))}
      </div>
    </Ask>
  )
}

/*
 * Renders a forwarded message as a card below the forwarder's own text: sender, recipients and date replace the header
 * the forwarding app wrote, and the content is never folded away like a quote. HTML mail gets the card inside its
 * frame; plain text gets it in the reader.
 */

import { Forward } from 'lucide-react'
import type { ReactNode } from 'react'
import { displayName } from '../../../server/text/addresses.ts'
import { Avatar } from '../components/Avatar'
import { hueFor, initialsOf } from '../../../server/colors.ts'
import { t } from '../i18n'
import { describe } from '../times'
import { forwardInText, mayForward, wrapForwards, type ForwardHeader } from '../../../server/mail/forwarded.ts'
import { parseMailto } from '../../../server/mail/mailto.ts'
import { linkify } from './links'
import { Named, recipientName, senderName } from './Recipients'
import type { Person } from '../../../server/api/mail.js'

type Own = (person: Person) => boolean

const toOf = (to: Person[], own: Own) => (to.length ? t('to {name}', { name: to.map((p) => recipientName(p, own)).join(', ') }) : '')

/** The header's date formatted for the UI if it parses; otherwise as the forwarding app wrote it. */
function shownDate(date: string) {
  const time = Date.parse(date.replace(/\s+at\s+/i, ' '))
  return Number.isNaN(time) ? date : describe(new Date(time))
}

// Lucide's forward icon as raw SVG, since the frame has no React.
const FORWARD = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 17 20 12 15 7"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/></svg>'

/** The HTML with each forwarded mail turned into a card (styled by frameStyle); null if it forwards none. */
export function markForwards(html: string, subject: string, own: Own): string | null {
  if (!mayForward(html, subject)) return null
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const make = (tag: string, className: string, text = '') => Object.assign(doc.createElement(tag), { className, textContent: text })
  const card = ({ from, date, to }: ForwardHeader) => {
    const element = make('div', 'dispatch-forwarded')
    const head = make('div', 'dispatch-forwarded-head')
    const avatar = make('span', 'dispatch-forwarded-avatar', initialsOf(displayName(from)))
    avatar.style.setProperty('--hue', String(hueFor(from.address ?? displayName(from))))
    const kind = make('span', 'dispatch-forwarded-kind', t('Forwarded'))
    kind.insertAdjacentHTML('afterbegin', FORWARD)
    // The sender link opens the person panel (handled in MailFrame).
    const name = from.address && !own(from) ? Object.assign(make('a', 'dispatch-forwarded-from', senderName(from, own)), { href: `mailto:${from.address}`, title: t('About {name}', { name: displayName(from) }) }) : make('strong', 'dispatch-forwarded-from', senderName(from, own))
    if (from.name) name.dataset.name = from.name
    const line = make('span', 'dispatch-forwarded-line')
    line.append(name)
    if (to.length) line.append(' ', make('span', 'dispatch-forwarded-to', toOf(to, own)))
    const who = make('span', 'dispatch-forwarded-who')
    who.append(kind, line)
    head.append(avatar, who)
    if (date) head.append(make('span', 'dispatch-forwarded-date', shownDate(date)))
    element.append(head, make('div', 'dispatch-forwarded-body'))
    return element
  }
  return wrapForwards(doc.body, subject, card) ? doc.documentElement.outerHTML : null
}

/** The person a card's sender link in the frame refers to. */
export const forwardSenderOf = (link: HTMLAnchorElement): Person => ({ name: link.dataset.name, address: parseMailto(link.href).to })

type Actions = { own: Own; onPerson?: (person: Person) => void; onPersonMenu?: (person: Person, at: { x: number; y: number }) => void }

/** Plain text with each forwarded mail as a card; a forward inside a forward gets its own nested card. */
export function ForwardedText({ text, subject, ...actions }: Actions & { text: string; subject: string }): ReactNode {
  const forward = forwardInText(text, subject)
  if (!forward) return linkify(text)
  return (
    <>
      {forward.note && linkify(forward.note)}
      <ForwardedCard header={forward.header} {...actions}>
        <ForwardedText text={forward.text} subject={forward.header.subject} {...actions} />
      </ForwardedCard>
    </>
  )
}

function ForwardedCard({ header: { from, date, to }, own, onPerson, onPersonMenu, children }: Actions & { header: ForwardHeader; children: ReactNode }) {
  return (
    <div className="forwarded-card" role="group" aria-label={t('Forwarded')}>
      <div className="forwarded-card-head">
        <Avatar person={from} small />
        <div className="forwarded-card-who">
          <span className="forwarded-card-kind">
            <Forward size={11} aria-hidden /> {t('Forwarded')}
          </span>
          <span>
            <Named person={from} onPerson={own(from) ? undefined : onPerson} onMenu={onPersonMenu}>
              <strong>{senderName(from, own)}</strong>
            </Named>
            {to.length > 0 && <span className="muted"> {toOf(to, own)}</span>}
          </span>
        </div>
        {date && <time className="muted small">{shownDate(date)}</time>}
      </div>
      <div className="forwarded-card-body">{children}</div>
    </div>
  )
}

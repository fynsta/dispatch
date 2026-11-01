/*
 * The mail a forward passes on, as a card of its own below what the forwarder wrote: who it was from, to whom and when,
 * in place of the header their app wrote, and the mail itself as it was, never folded away as a quote is. HTML mail gets
 * it in its frame; plain text in the reader.
 */

import { Forward } from 'lucide-react'
import type { ReactNode } from 'react'
import { displayName, type Person } from '../api'
import { Avatar } from '../components/Avatar'
import { hueFor, initialsOf } from '../../../server/colors.js'
import { t } from '../i18n'
import { stamp } from '../times'
import { forwardInText, mayForward, wrapForwards, type ForwardHeader } from '../../../server/mail/forwarded.js'
import { linkify } from './MessageBody'
import { Named } from './Recipients'

type Own = (person: Person) => boolean

const nameOf = (person: Person, own: Own) => (own(person) ? t('Me') : displayName(person))
const toOf = (to: Person[], own: Own) => (to.length ? t('to {name}', { name: to.map((p) => (own(p) ? t('me') : displayName(p))).join(', ') }) : '')

/** The header's date in the reader's own way, where it can be read; else as the forwarder's app wrote it. */
export function shownDate(date: string) {
  const time = Date.parse(date.replace(/\s+at\s+/i, ' '))
  return Number.isNaN(time) ? date : stamp(new Date(time))
}

// Lucide's forward, for the frame, which has no React.
const FORWARD = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 17 20 12 15 7"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/></svg>'

/** HTML mail with each mail it forwards as a card (frameStyle styles it), or null where it forwards none. */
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
    // The sender opens the person panel, as a message's does (MailFrame).
    const name = from.address && !own(from) ? Object.assign(make('a', 'dispatch-forwarded-from', nameOf(from, own)), { href: `mailto:${from.address}`, title: t('About {name}', { name: displayName(from) }) }) : make('strong', 'dispatch-forwarded-from', nameOf(from, own))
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

/** The person a card's sender in the frame stands for. */
export const personOf = (link: HTMLAnchorElement): Person => ({ name: link.dataset.name, address: link.href.replace(/^mailto:/i, '') })

type Actions = { own: Own; onPerson?: (person: Person) => void; onPersonMenu?: (person: Person, at: { x: number; y: number }) => void }

/** Plain text with each mail it forwards as a card, a forward in a forward in its own. */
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
              <strong>{nameOf(from, own)}</strong>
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

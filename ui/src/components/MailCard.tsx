import { Mail } from 'lucide-react'
import type { TaskMail } from '../api'
import { locale, t } from '../i18n'
import { titled } from '../keys'
import { Avatar } from './Avatar'

/** A message something came from, a task or an event, as a card that opens it: whom it is from, its subject and day. */
export function MailCard({ mail, keys, onOpen }: { mail: TaskMail; keys?: string; onOpen: (mail: TaskMail) => void }) {
  return (
    <button className="mail-card" title={titled(t('Open the conversation'), keys)} onClick={() => onOpen(mail)}>
      {mail.from ? <Avatar person={{ name: mail.from, address: '' }} small /> : <Mail size={15} />}
      <strong>{mail.subject || t('The conversation it was made from')}</strong>
      {mail.date && <time>{new Date(mail.date).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}</time>}
      <span className="muted">{mail.from ? t('From {name}', { name: mail.from }) : t('Opens where it is now')}</span>
    </button>
  )
}

import { t } from '../i18n'
import { fullDate, shortDate } from '../times'
import { titled } from '../keys'
import { useFolderNow } from '../mail/useFolderNow'
import type { TaskMail } from '../../../server/api/tasks.js'

export function MailCard({ mail, keys, onOpen }: { mail: TaskMail; keys?: string; onOpen: (mail: TaskMail) => void }) {
  const folder = useFolderNow(mail)
  const from = mail.from ? t('From {name}', { name: mail.from }) : t('Opens where it is now')
  return (
    <button className="mail-card" title={titled(t('Open the conversation'), keys)} onClick={() => onOpen(mail)}>
      <strong>{mail.subject || t('The conversation it was made from')}</strong>
      {mail.date && <time title={fullDate(mail.date)}>{shortDate(mail.date)}</time>}
      <span className="muted">{folder ? `${from} · ${t('in {folder}', { folder })}` : from}</span>
    </button>
  )
}

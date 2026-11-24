import type { ReactNode } from 'react'
import { t } from '../i18n'
import { useFolderNow } from '../mail/useFolderNow'
import type { TaskMail } from '../../../server/api/tasks.js'

export function ToldBy({ lead, mail, earlier, onOpen }: { lead: ReactNode; mail: TaskMail; earlier?: boolean; onOpen: (messageId: string) => void }) {
  const folder = useFolderNow(mail)
  const which = earlier ? t('earlier mail') : t('later mail')
  return (
    <span className="note-line told-by">
      {lead}
      {' · '}
      <button type="button" className="link" onClick={() => onOpen(mail.messageId)}>
        {folder ? t('{mail}, in {folder}', { mail: which, folder }) : which} ›
      </button>
    </span>
  )
}

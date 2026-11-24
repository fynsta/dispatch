import { useState } from 'react'
import { useCalled } from '../useCalled'
import { folderName } from './folders'
import type { TaskMail } from '../../../server/api/tasks.js'

export function useFolderNow(mail: TaskMail) {
  const [folder, setFolder] = useState<string | null>(null)
  useCalled('GET /api/where', [{ messageId: mail.messageId, ...(mail.accountId && { account: mail.accountId }) }], [mail.messageId, mail.accountId], (found) =>
    setFolder(found?.place && found.place.role !== 'inbox' ? folderName(found.place) : null),
  )
  return folder
}

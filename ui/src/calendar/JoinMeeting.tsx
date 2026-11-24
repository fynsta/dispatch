import { Video } from 'lucide-react'
import { t } from '../i18n'
import { meetingName } from './calendar'

export const JoinMeeting = ({ url }: { url: string }) => (
  <a className="button meeting-join" href={url} target="_blank" rel="noreferrer">
    <Video size={15} /> {t('Join {meeting}', { meeting: meetingName(url) })}
  </a>
)

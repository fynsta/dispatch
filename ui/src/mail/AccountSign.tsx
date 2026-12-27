import { CloudOff, RefreshCw } from 'lucide-react'
import { classes } from '../classes'
import { t } from '../i18n'
import { offlineHint } from './offline'

type Props = { offline: boolean; cutOff: boolean; waiting: boolean; downloading: boolean; onWaiting: () => void }

export function AccountSign({ offline, cutOff, waiting, downloading, onWaiting }: Props) {
  if (offline || waiting) {
    const title = offline ? offlineHint(cutOff) : t('Catching up on what you did offline.')
    return (
      <button className={classes('account-sign', !offline && 'turning')} title={title} aria-label={title} onClick={onWaiting}>
        {offline ? <CloudOff size={13} /> : <RefreshCw size={12} />}
      </button>
    )
  }
  if (!downloading) return null
  const title = t('Downloading mail. Search may miss some until it’s done.')
  return (
    <span className="account-sign turning" role="img" title={title} aria-label={title}>
      <RefreshCw size={12} />
    </span>
  )
}

import { t } from '../i18n'

export const offlineLabel = (cutOff: boolean) => (cutOff ? t('Mail can’t get through') : t('Offline'))

export const offlineHint = (cutOff: boolean) => (cutOff ? t('Mail can’t get through on this network. Turn on a VPN or use another network.') : t('Offline. Your changes wait until it’s back.'))

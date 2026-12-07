import { ImageOff } from 'lucide-react'
import { Strip } from '../components/Strip'
import { t } from '../i18n'
import { senderDomain } from './reading'

export type Held = 'images' | 'previews'

function sayHeld(held: Held, forwarded: boolean) {
  if (held === 'previews') return t('File previews are off for this sender.')
  return forwarded ? t('Images in the forwarded mail are off to prevent tracking.') : t('Images are off to prevent tracking.')
}

export function ImagesOff({ held, asked, sender, onShow, onAllow }: { held: Held; asked: string; sender: string | undefined; onShow: () => void; onAllow: (whose: string) => void }) {
  const domain = senderDomain(asked)
  const forwarded = Boolean(asked) && asked !== sender?.toLowerCase()
  return (
    <Strip
      className="images-off"
      icon={<ImageOff size={15} />}
      actions={
        <>
          <button className="link" onClick={onShow}>
            {t('Show')}
          </button>
          {asked && (
            <button className="link" title={t('Always show images from {sender}', { sender: asked })} onClick={() => onAllow(asked)}>
              {t('Allow sender')}
            </button>
          )}
          {domain && (
            <button className="link" title={t('Always show images from anyone at {domain}', { domain })} onClick={() => onAllow(`@${domain}`)}>
              {t('Allow domain')}
            </button>
          )}
        </>
      }
    >
      <span>{sayHeld(held, forwarded)}</span>
    </Strip>
  )
}

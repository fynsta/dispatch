import { ImageOff } from 'lucide-react'
import { Strip } from '../components/Strip'
import { t } from '../i18n'
import { senderDomain } from './reading'

export function ImagesOff({ previewsOnly, asked, forwarded, onShow, onAllow }: { previewsOnly: boolean; asked: string; forwarded: boolean; onShow: () => void; onAllow: (whose: string) => void }) {
  const domain = senderDomain(asked)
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
      <span>{previewsOnly ? t('File previews are off for this sender.') : forwarded ? t('Images in the forwarded mail are off to prevent tracking.') : t('Images are off to prevent tracking.')}</span>
    </Strip>
  )
}

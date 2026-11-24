import { useFramePictures } from '../mail/images'
import { MailFrame } from '../mail/MailFrame'

export function QuoteFrame({ html, images, dark }: { html: string; images: boolean; dark: boolean }) {
  const pictures = useFramePictures(html)
  return <MailFrame html={pictures.html || html} remote={images} shown={pictures.shown} dark={dark} onShowImage={pictures.showOne} />
}

import { useFramePictures } from '../mail/images'
import { MailFrame } from '../mail/MessageBody'

/** The quoted mail of a reply or forward. `images` loads all remote images; otherwise each shows as a box until clicked. */
export function QuoteFrame({ html, images, dark }: { html: string; images: boolean; dark: boolean }) {
  const pictures = useFramePictures(html)
  return <MailFrame html={pictures.html || html} remote={images} shown={pictures.shown} dark={dark} onShowImage={pictures.showOne} />
}

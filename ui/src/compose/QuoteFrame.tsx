import { useFramePictures } from '../mail/images'
import { MailFrame } from '../mail/MessageBody'

/**
 * The mail a reply quotes or a forward passes on, below what is written, with its images from the web as the reader
 * showed them: `images` shows them all; without it they stay as boxes, each shown on a click.
 */
export function QuoteFrame({ html, images, dark }: { html: string; images: boolean; dark: boolean }) {
  const pictures = useFramePictures(html)
  return <MailFrame html={pictures.html || html} remote={images} shown={pictures.shown} dark={dark} onShowImage={pictures.showOne} />
}

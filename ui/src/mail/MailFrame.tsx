import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { originalAt, piecesIn, showTranslations, type Piece } from '../ai/inPlace'
import { useAppearance } from '../appearance'
import { darken } from './dark'
import { t } from '../i18n'
import { inField } from '../keys'
import { decoded } from '../compose/mailto'
import { personOf } from './forwards'
import { linkText } from './links'
import { imagesOff } from './images'
import type { Props } from './Reader'
import { playersIn } from '../components/VideoPlayer'
import videoPlayerStyle from '../styles/video-player.css?raw'
import appFont from '@fontsource-variable/dm-sans/opsz.css?inline'

// Mail is shown with its own styles in a script-free frame; links open in a new window, which the app hands to the browser.
// The frame and printing can't read the app's CSS tokens, so these repeat those of styles.css, light and dark.
export const MAIL_COLOURS = {
  light: { ink: '#192127', page: '#fff', link: '#245acb', line: '#e2e7eb', muted: '#525e66' },
  dark: { ink: '#e6ebee', page: '#12171b', link: '#8cadf8', line: '#283038', muted: '#a3aeb5' },
}

/** How mail shows a quote, in the frame and printed. */
export const quoteStyle = ({ line, muted }: (typeof MAIL_COLOURS)['light']) => `blockquote { margin: 0 0 0 .5em; padding-left: 1em; border-left: 2px solid ${line}; color: ${muted}; }`

export const frameStyle = (dark: boolean, size: number) => {
  const scheme = dark ? 'dark' : 'light'
  const colours = MAIL_COLOURS[scheme]
  const { ink, page, link, line, muted } = colours
  // No referrer: allowed remote images mustn't learn the local server's origin and port.
  return `<base target="_blank"><meta name="referrer" content="no-referrer"><style>
  :root { color-scheme: ${scheme}; }
  /* break-word, not anywhere: anywhere lets tables shrink a narrow column to a letter a line. */
  ${appFont}
  body { margin: 0; font: ${size}px/1.65 'DM Sans Variable', -apple-system, sans-serif; color: ${ink}; background: ${page}; overflow-wrap: break-word; }
  body > :first-child, body > :first-child > :first-child { margin-top: 0; }
  body > :last-child, body > :last-child > :last-child { margin-bottom: 0; }
  /* Mail sized to its frame would grow the frame it is measured by, without end. :root outranks the mail's own
     html, body { height: 100% !important }, which comes after. */
  :root, :root > body { height: auto !important; min-height: 0 !important; }
  /* The frame is as tall as the mail: scrolling up and down is the reader's, which a frame able to would take from it. */
  html { overflow-y: hidden !important; }
  img, video { max-width: 100%; height: auto; }
  /* Table mail is laid out for quirks mode, where an image alone in a cell leaves no gap for a descender below it. */
  :is(td, th) > img:only-child, :is(td, th) > a:only-child > img:only-child { vertical-align: bottom; }
  /* A long line in a pre wraps, as on the blogs that quote prompts in one, rather than shrinking the whole mail to fit it (fitWidth). */
  pre { white-space: pre-wrap; }
  /* An image left off keeps its place as a box, shown on a click. */
  img[data-blocked-src] { display: inline-block; min-width: 24px; min-height: 24px; border-radius: 4px; background: color-mix(in srgb, ${ink} 7%, transparent) url("data:image/svg+xml,${IMAGE_OFF(muted)}") center / 16px no-repeat; vertical-align: middle; cursor: pointer; }
  .dispatch-pictures img:not(a img, [data-blocked-src]) { cursor: zoom-in; }
  a { color: ${link}; }
  /* Form controls a feed sends without its site's stylesheet, as Substack's subscribe box. :where keeps them below any
     mail's own rules. */
  :where(input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file], [type=image], [type=hidden]), button, select, textarea) { margin: 0 .3em .3em 0; padding: .45em .8em; border: 1px solid ${line}; border-radius: 6px; font: inherit; font-size: .9em; line-height: 1.4; color: inherit; background: ${page}; vertical-align: middle; }
  :where(button, input[type=submit], input[type=button], input[type=reset]) { border-color: ${link}; font-weight: 600; color: ${page}; background: ${link}; }
  /* Without scripts, a button no form takes does nothing, as the share and enlarge buttons Substack puts over images. */
  button:not(form button, [form]) { display: none; }
  /* What ⌘F found, and the match gone to (findInPage.ts). */
  ::highlight(find) { background-color: ${link}38; }
  ::highlight(find-current) { background-color: ${link}80; }
  ${quoteStyle(colours)}
  /* The mail a forward passes on (forwards.tsx), as styles/forwarded.css shows it in plain text. */
  .dispatch-forwarded { margin: 1.2em 0 0; border: 1px solid ${line}; border-radius: 8px; background: color-mix(in srgb, ${ink} 2.5%, ${page}); }
  .dispatch-forwarded:first-child { margin-top: 0; }
  .dispatch-forwarded .dispatch-forwarded { background: ${page}; }
  .dispatch-forwarded-head { display: flex; align-items: flex-start; gap: 10px; padding: 10px 14px; border-bottom: 1px solid ${line}; font-size: 13px; line-height: 1.45; }
  .dispatch-forwarded-avatar { flex: none; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; font-size: 10.5px; font-weight: 700; background: hsl(var(--hue) ${dark ? '28% 30%' : '55% 88%'}); color: ${ink}; }
  .dispatch-forwarded-who { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .dispatch-forwarded-kind { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: ${muted}; }
  .dispatch-forwarded-line { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .dispatch-forwarded-from { font-weight: 600; color: ${ink}; text-decoration: none; }
  a.dispatch-forwarded-from:hover { text-decoration: underline; }
  .dispatch-forwarded-to, .dispatch-forwarded-date { color: ${muted}; }
  .dispatch-forwarded-date { flex: none; font-size: 12px; font-variant-numeric: tabular-nums; }
  .dispatch-forwarded-body { padding: 12px 14px 14px; }
  /* Footnotes, as Substack, Markdown and WordPress mark them: a small raised number in the text, and the notes at the end
     each beside its number, both links to the other (goTo). A sup around a number is undone, as the number raises itself. */
  sup:has(> a[href^="#"]:only-child) { vertical-align: baseline; font-size: 1em; line-height: 0; }
  :is(a.footnote-anchor, a.footnote-ref, a[role="doc-noteref"], sup > a[href^="#"], a.footnote-number) { display: inline-block; min-width: 1.6em; padding: 0 .35em; box-sizing: border-box; border-radius: 999px; background: color-mix(in srgb, ${link} 14%, transparent); font-size: .7em; font-weight: 600; line-height: 1.6; text-align: center; text-decoration: none; }
  :is(a.footnote-anchor, a.footnote-ref, a[role="doc-noteref"], sup > a[href^="#"]) { position: relative; top: -.5em; margin: 0 .15em; }
  .footnote { display: flex; gap: .6em; align-items: baseline; margin: .6em 0; border-radius: 6px; font-size: .9em; color: ${muted}; }
  :not(.footnote) + .footnote { margin-top: 2em; padding-top: 1.2em; border-top: 1px solid ${line}; border-radius: 0; }
  .footnote-content > :first-child { margin-top: 0; }
  .footnote-content > :last-child { margin-bottom: 0; }
  a.dispatch-back { margin-left: .3em; text-decoration: none; }
  /* Where a link in the mail went, for a moment. */
  .dispatch-arrived { animation: dispatch-arrived 1.6s ease-out; }
  @keyframes dispatch-arrived { from { background-color: ${link}40; } }
  /* Text still being translated, shown as it was meanwhile. */
  [data-dispatch-pending] { opacity: .45; transition: opacity .25s; }
  /* Mail wider than the frame scrolls under the app's thumb (styles.css). */
  ::-webkit-scrollbar { width: 12px; height: 12px; background: transparent; }
  ::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-thumb { min-width: 32px; border: 3px solid transparent; border-radius: 999px; background: color-mix(in srgb, ${ink} 24%, transparent); background-clip: padding-box; }
  ::-webkit-scrollbar-thumb:hover, ::-webkit-scrollbar-thumb:active { border-width: 2px; background-color: color-mix(in srgb, ${ink} 45%, transparent); }
  ${videoPlayerStyle}
  /* Embeds a feed sent, as links (withEmbedsLinked): a video's thumbnail cropped to the video's shape, under a play
     button, and anything else as a card. */
  a.dispatch-video { position: relative; display: inline-block; max-width: 100%; vertical-align: top; line-height: 0; border-radius: 8px; overflow: hidden; }
  a.dispatch-video img { width: 560px; max-width: 100%; aspect-ratio: 16 / 9; object-fit: cover; }
  a.dispatch-video::after { content: ""; position: absolute; top: 50%; left: 50%; width: 64px; height: 44px; margin: -22px 0 0 -32px; border-radius: 12px; background: rgb(0 0 0 / .65) url("data:image/svg+xml,${PLAY}") 54% 50% / 20px no-repeat; transition: background-color .15s; }
  a.dispatch-video:hover::after { background-color: rgb(0 0 0 / .85); }
  a.dispatch-embed { display: inline-flex; gap: .5em; align-items: center; max-width: 100%; padding: .55em .9em; box-sizing: border-box; border: 1px solid ${line}; border-radius: 8px; color: ${ink}; font-weight: 600; text-decoration: none; }
  a.dispatch-embed::after { content: "↗"; color: ${muted}; font-weight: 400; }
  a.dispatch-embed:hover { border-color: ${link}; }
</style>`
}

// Lucide's image-off icon in a frame color, for the placeholder box of a blocked image.
const IMAGE_OFF = (colour: string) =>
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${colour}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="2" x2="22" y1="2" y2="22"/><path d="M10.41 10.41a2 2 0 1 1-2.83-2.83"/><line x1="13.5" x2="6" y1="13.5" y2="21"/><line x1="18" x2="21" y1="12" y2="15"/><path d="M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.052-.22 1.41-.59"/><path d="M21 15V5a2 2 0 0 0-2-2H9"/></svg>`,
  )

const PLAY = encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="white"><path d="M6 3.5v17a1 1 0 0 0 1.5.86l14-8.5a1 1 0 0 0 0-1.72l-14-8.5A1 1 0 0 0 6 3.5Z"/></svg>')

// Mail text size in px for each app text size.
const FRAME_TEXT = { small: 13, medium: 14, large: 15 }

// Until images are allowed the frame loads nothing from the web; images the message carries as data: URIs still show.
// Images shown one at a time are allowed by their URLs.
const nothingRemote = (allowed: string[] = []) =>
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:${allowed.map((source) => ` ${source}`).join('')}; style-src 'unsafe-inline'; font-src data:${APP_FONT_FILES.map((file) => ` ${file}`).join('')}">`

const APP_FONT_FILES = [...appFont.matchAll(/url\(["']?([^"')]+)/g)].map(([, url]) => url).filter((url) => !url.startsWith('data:')).map((url) => new URL(url, location.href).href)

/**
 * Renders mail in its iframe. With images off, remote images stay as boxes (images.ts) and the URLs in `shown` are
 * let through: clicking a box that isn't in a link shows it (`onShowImage`); right-click offers to (`onImage`).
 */
export function MailFrame({
  html,
  remote,
  shown,
  dark,
  translations,
  onPieces,
  onLink,
  onSelection,
  onImage,
  onShowImage,
  onPicture,
  onOpen,
  onHover,
  onPerson,
  onPersonMenu,
  onReady,
}: {
  html: string
  remote: boolean
  shown?: string[]
  dark: boolean
  /** Each piece of the mail's text translated, by its index as `onPieces` gave it, where it has arrived; left out, the mail shows as written. */
  translations?: (string | undefined)[]
  /** The texts of the mail's pieces, each time it is laid out (inPlace.ts). */
  onPieces?: (texts: string[]) => void
  onLink?: (url: string, x: number, y: number) => void
  /** Text selected in the mail was right-clicked. */
  onSelection?: (text: string, x: number, y: number) => void
  onImage?: (src: string, x: number, y: number, link?: string) => void
  onShowImage?: (src: string) => void
  /** A picture that isn't a link was clicked, to show it larger. */
  onPicture?: (src: string, name: string) => void
  /** A link was clicked, before it opens; returning true prevents opening because the reader asks first. */
  onOpen?: (url: string) => boolean
  /** The link under the pointer and the pointer's window position; null when the pointer leaves it. */
  onHover?: (url: string | null, x?: number, y?: number, note?: boolean) => void
  /** The sender of a forwarded mail (forwards.tsx) was clicked (`onPerson`) or right-clicked (`onPersonMenu`). */
  onPerson?: Props['onPerson']
  onPersonMenu?: Props['onPersonMenu']
  /** The mail has loaded in the frame, so find can search it. */
  onReady?: () => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(240)
  const off = useMemo(() => (remote ? null : imagesOff(html, shown)), [html, remote, shown])
  // The frame sends no referrer (frameStyle); strip the mail's own referrer meta tags, since the last one in a page wins.
  const page = useMemo(() => (dark ? darken(off?.html ?? html) : (off?.html ?? html)).replace(/<meta\b[^<>]*\bname\s*=\s*["']?referrer\b[^<>]*>/gi, ''), [html, off, dark])
  const size = FRAME_TEXT[useAppearance().textSize ?? 'medium']
  const policy = off ? nothingRemote(off.allowed) : ''
  const source = '<!doctype html>' + policy + frameStyle(dark, size) + page

  const pieces = useRef<Piece[]>([])
  const [laidOut, setLaidOut] = useState(0)
  // How far the mail is pinched larger than it fits.
  const scale = useRef(1)
  useLayoutEffect(() => {
    scale.current = 1
    const doc = frame.current!.contentDocument!
    doc.open()
    doc.write(source)
    doc.close()
    return fit(doc)
  }, [source])
  useLayoutEffect(() => showTranslations(pieces.current, translations), [translations, laidOut])
  const translated = useRef(translations)
  translated.current = translations

  /** Sets the frame height to the mail's. A page is never shorter than its frame, so mail shorter than the frame is
   * measured by its own box, rounded up (a fraction of a pixel short would scroll). */
  function measure() {
    const doc = frame.current?.contentDocument
    if (!doc) return
    fitWidth(doc, scale.current)
    const own = Math.ceil(doc.documentElement.getBoundingClientRect().height)
    setHeight(own < frame.current!.clientHeight ? own : Math.max(own, doc.documentElement.scrollHeight))
  }

  function fit(doc: Document) {
    readOnly(doc)
    keepSizes(doc)
    backArrows(doc)
    linkText(doc)
    opensOutside(doc)
    playersIn(doc)
    pieces.current = piecesIn(doc.body)
    onPieces?.(pieces.current.map((piece) => piece.text))
    setLaidOut((n) => n + 1)
    measure()
    // Re-measure whenever the mail changes size: an image or font arrives, or the frame narrows and text wraps.
    const view = doc.defaultView as (Window & typeof globalThis) | null
    const sizes = view?.ResizeObserver && new view.ResizeObserver(measure)
    sizes?.observe(doc.body)
    // Forwards keys typed while the mail has focus to the app's shortcuts, except keys typed into a field in the mail
    // (a survey's), which the window would otherwise see as coming from no field. Caps Lock is passed as `modifierCapsLock`.
    doc.onkeydown = (e) => {
      if (inField(e.target)) return
      const { key, code, shiftKey, ctrlKey, altKey, metaKey, repeat, isComposing, bubbles, cancelable } = e
      const modifierCapsLock = e.getModifierState?.('CapsLock')
      window.dispatchEvent(new KeyboardEvent('keydown', { key, code, shiftKey, ctrlKey, altKey, metaKey, repeat, isComposing, bubbles, cancelable, modifierCapsLock }))
    }
    // Right-clicking a blocked image or a link shows its menu at the pointer's window position; elsewhere no menu.
    doc.oncontextmenu = (e) => {
      const target = e.target as Element | null
      const link = target?.closest?.('a[href]:not([href^="#"])') as HTMLAnchorElement | null
      const image = target?.closest?.('img[data-blocked-src]')?.getAttribute('data-blocked-src')
      const at = frame.current!.getBoundingClientRect()
      if (link?.matches('.dispatch-forwarded-from') && onPersonMenu) (e.preventDefault(), onPersonMenu(personOf(link), { x: at.left + e.clientX, y: at.top + e.clientY }))
      else if (image && onImage) (e.preventDefault(), onImage(image, at.left + e.clientX, at.top + e.clientY, link?.href))
      else if (link && onLink) (e.preventDefault(), onLink(link.href, at.left + e.clientX, at.top + e.clientY))
      else if (onSelection && doc.getSelection()?.toString().trim()) (e.preventDefault(), onSelection(doc.getSelection()!.toString().trim(), at.left + e.clientX, at.top + e.clientY))
    }
    // Clicking a blocked image shows it, unless it is inside a link, which opens as it would with the image loaded.
    doc.onclick = (e) => {
      const target = e.target as Element | null
      // A link to a place in the mail (a footnote, or the way back from it) scrolls there; left alone it would load the
      // app's own page in the frame.
      const place = target?.closest?.('a[href^="#"]')
      if (place) return void (e.preventDefault(), goTo(doc, place.getAttribute('href')!.slice(1)))
      const link = target?.closest?.('a[href]') as HTMLAnchorElement | null
      if (link?.matches('.dispatch-forwarded-from') && onPerson) return void (e.preventDefault(), onPerson(personOf(link)))
      if (link && onOpen?.(link.href)) return void e.preventDefault()
      if (link) return
      const image = target?.closest?.('img[data-blocked-src]')?.getAttribute('data-blocked-src')
      if (image && onShowImage) return void (e.preventDefault(), onShowImage(image))
      const picture = target?.closest?.('img') as HTMLImageElement | null
      // Only one the frame's policy let load: the window's policy would fetch what the frame's kept out.
      if (picture?.naturalWidth && onPicture) (e.preventDefault(), onPicture(picture.currentSrc || picture.src, picture.alt.trim() || t('Image')))
    }
    // Pinching, which reaches the page as a wheel with Ctrl held, zooms the mail.
    const pinch = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      scale.current = Math.min(Math.max(scale.current * Math.exp(-e.deltaY / 100), 1), MOST)
      measure()
    }
    doc.addEventListener('wheel', pinch, { passive: false })
    // A middle click opens a link in a new window without a click event, so the reader's confirmation is applied here too.
    doc.onauxclick = (e) => {
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (link && e.button === 1 && onOpen?.(link.href)) e.preventDefault()
    }
    // Reports the link under the pointer (or a footnote's text) for the reader to show.
    doc.onmousemove = (e) => {
      const at = frame.current!.getBoundingClientRect()
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      const href = link?.getAttribute('href') ?? ''
      if (link?.matches('[role="doc-noteref"], .footnote-anchor, .footnote-ref, sup > a[href^="#"]') && href.startsWith('#')) {
        const place = placeIn(doc, href.slice(1))
        const content = place?.closest('.footnote')?.querySelector('.footnote-content') ?? place
        const note = content?.cloneNode(true) as Element | undefined
        note?.querySelectorAll('[role="doc-backlink"], .footnote-backref, .reversefootnote, .dispatch-back').forEach((back) => back.remove())
        onHover?.(note?.textContent?.trim() || null, at.left + e.clientX, at.top + e.clientY, true)
      } else if (!link && translated.current) onHover?.(originalAt(pieces.current, e.target as Element), at.left + e.clientX, at.top + e.clientY, true)
      else onHover?.(href.startsWith('#') ? null : link?.href ?? null, at.left + e.clientX, at.top + e.clientY)
    }
    doc.documentElement.onmouseleave = () => onHover?.(null)
    if (onPicture) doc.documentElement.classList.add('dispatch-pictures')
    onReady?.()
    return () => (sizes?.disconnect(), doc.removeEventListener('wheel', pinch))
  }

  // Chromium answers the mail's prefers-color-scheme from the frame's own color-scheme, not its document's; left to
  // inherit the app's, mail shown as sent in the dark scheme would still take its dark styles.
  return (
    <iframe
      // A document keeps the policy it was first written with, so a looser one needs a new frame.
      key={policy}
      ref={frame}
      className="mail"
      title={t('Message')}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      allow="fullscreen"
      style={{ height, colorScheme: dark ? 'dark' : 'light' }}
    />
  )
}

/** The element a `#id` link names, by its id or else its name. */
function placeIn(doc: Document, id: string): Element | null {
  const name = decoded(id)
  return name ? (doc.getElementById(name) ?? doc.getElementsByName(name)[0] ?? null) : null
}

/** Scrolls to the element a `#id` link names (centered in the reader) and highlights it briefly: a whole footnote rather than just its number. */
function goTo(doc: Document, id: string) {
  const place = placeIn(doc, id)
  if (!place) return
  const reducedMotion = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  place.scrollIntoView?.({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' })
  const highlighted = place.closest('.footnote') ?? place
  highlighted.classList.remove('dispatch-arrived')
  void (highlighted as HTMLElement).offsetWidth
  highlighted.classList.add('dispatch-arrived')
}

/** Makes every link in the mail open in a new window (which the app hands to the browser), whatever target the mail names:
 * `_self` or a frame name would load the page inside the reader. */
export function opensOutside(doc: Document) {
  for (const link of doc.querySelectorAll('a[href], area[href]')) if (!link.getAttribute('href')!.startsWith('#')) link.setAttribute('target', '_blank')
}

/** Takes away the editing some mail asks for (a builder's leftover `contenteditable`), under which a click on a link places a caret. */
export function readOnly(doc: Document) {
  for (const editable of doc.querySelectorAll('[contenteditable]')) editable.removeAttribute('contenteditable')
}

/** Substack footnotes only link back from their numbers; adds a ↩ link at the end of each note, like Markdown footnotes have. */
function backArrows(doc: Document) {
  for (const note of doc.querySelectorAll('.footnote')) {
    const number = note.querySelector(':scope > a.footnote-number[href^="#"]')
    if (!number || note.querySelector('a.dispatch-back, a.footnote-backref, a[role="doc-backlink"]')) continue
    const back = doc.createElement('a')
    back.className = 'dispatch-back'
    back.href = number.getAttribute('href')!
    back.textContent = '↩'
    back.setAttribute('aria-label', t('Back to the text'))
    const content = note.querySelector('.footnote-content') ?? note
    ;(content.lastElementChild ?? content).append(back)
  }
}

// Minimum zoom: mail wider than this shrinks no further and scrolls sideways, since smaller text would be unreadable.
const SMALLEST = 0.5
// How far pinching zooms mail in, as a multiple of its fitted size.
const MOST = 4

/** Shrinks mail laid out wider than its frame (newsletters' fixed-width tables) to fit, like Gmail's apps, instead of
 * scrolling sideways, then zooms it by the `scale` pinched. Measured at natural size each time, adding the right padding
 * that overflow leaves out. */
function fitWidth(doc: Document, scale: number) {
  const root = doc.documentElement
  doc.body.style.zoom = ''
  const wide = root.scrollWidth + (parseFloat(doc.defaultView?.getComputedStyle(doc.body).paddingRight ?? '') || 0)
  const fit = root.scrollWidth > root.clientWidth + 1 ? Math.max(root.clientWidth / wide, SMALLEST) : 1
  if (fit * scale !== 1) doc.body.style.zoom = String(fit * scale)
}

const PIXELS = /^\s*\d+(?:\.\d+)?(?:px)?\s*$/
const pixelsOf = (size: string | null) => (size && PIXELS.test(size) ? parseFloat(size) : null)

/** Keeps images at the size their attributes give. The frame's `height: auto`, which keeps shrunk images in proportion,
 * would otherwise take the proportions of the file: GitHub's avatars (`height="60"` with `width: auto`) would show at
 * their file's size, and a divider of `width="396" height="1"` made from a 12 px square as a 396 px square. */
export function keepSizes(doc: Document) {
  for (const img of doc.images) {
    const height = pixelsOf(img.getAttribute('height'))
    if (height === null || img.style.height) continue
    if (!img.hasAttribute('width') || img.style.width === 'auto') img.style.height = `${height}px`
    else {
      const width = pixelsOf(img.getAttribute('width'))
      if (width && height) img.style.aspectRatio = `${width} / ${height}`
    }
  }
}

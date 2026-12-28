import { describe } from '../times'
import { isTextBox } from '../../../server/mail/pdfPages.ts'

export type Annotation = {
  id: string
  subtype: string
  contentsObj?: { str: string } | null
  overlaidText?: string
  textPosition?: [left: number, lastBaseline: number]
  defaultAppearanceData?: { fontSize: number }
  file?: { filename: string }
}

const icons = import.meta.glob<string>('../../../node_modules/pdfjs-dist/web/images/annotation-*.svg', { query: '?url&no-inline', import: 'default', eager: true })

const iconNamed = (name: string) => icons[`../../../node_modules/pdfjs-dist/web/images/${name}`]

const unspaced = (text = '') => text.replace(/\s+/g, '')

const repeatsThePage = (annotation: Annotation) =>
  isTextBox(annotation) || (Boolean(annotation.overlaidText) && unspaced(annotation.contentsObj?.str) === unspaced(annotation.overlaidText))

const withoutNote = (annotation: Annotation) => ({ ...annotation, contentsObj: null, richText: null, popupRef: null })

export const withoutRepeats = (annotations: Annotation[]): Annotation[] => annotations.map((annotation) => (repeatsThePage(annotation) ? withoutNote(annotation) : annotation))

export const isOnNote = (target: Element) => Boolean(target.closest('.popupTriggerArea, .popupAnnotation'))

export function closeNotes(container: HTMLElement) {
  const open = [...container.querySelectorAll<HTMLElement>('.popupAnnotation:not([hidden])')]
  // pdf.js closes a note that a click has opened only when the note is clicked again.
  for (const note of open) note.dispatchEvent(new MouseEvent('click'))
  return open.some((note) => note.hidden)
}

// pdf.js names an icon by a path prefix, which bundled files with hashed names don't share.
function showIcons(layer: HTMLElement) {
  for (const icon of layer.querySelectorAll<HTMLImageElement>('img[src^="annotation-"]')) {
    icon.src = iconNamed(icon.getAttribute('src')!) ?? iconNamed('annotation-note.svg')
    icon.alt = ''
  }
}

// pdf.js makes a note's card when it first opens, and leaves its date empty for the translations of its own viewer.
function dateNotes(layer: HTMLElement) {
  const opened = new MutationObserver(() => {
    for (const date of layer.querySelectorAll<HTMLTimeElement>('.popupDate:empty')) date.textContent = describe(new Date(date.dateTime))
  })
  opened.observe(layer, { childList: true, subtree: true })
}

function layWordsOver(textBox: HTMLElement, { textPosition, defaultAppearanceData }: Annotation) {
  const words = textBox.querySelector<HTMLElement>('.annotationTextContent')
  if (!words || !textPosition || !defaultAppearanceData) return
  const [left, lastBaseline] = textPosition
  words.style.setProperty('--left', String(left))
  words.style.setProperty('--last-baseline', String(lastBaseline))
  words.style.setProperty('--font-height', String(defaultAppearanceData.fontSize))
}

// pdf.js opens an attached file on a double click, and only its note on a click or ↵.
function openOnClick(attached: HTMLElement, filename: string) {
  const icon = attached.firstElementChild!
  const open = (e: Event) => (e.stopImmediatePropagation(), icon.dispatchEvent(new MouseEvent('dblclick')))
  attached.title = filename
  attached.setAttribute('role', 'button')
  attached.addEventListener('click', (e) => (e.detail > 1 ? e.stopImmediatePropagation() : open(e)), true)
  attached.addEventListener('dblclick', (e) => e.isTrusted && e.stopImmediatePropagation(), true)
  attached.addEventListener('keydown', (e) => e.key === 'Enter' && open(e), true)
}

export function adapt(layer: HTMLElement, annotations: Annotation[]) {
  for (const annotation of annotations) {
    const section = layer.querySelector<HTMLElement>(`[data-annotation-id="${annotation.id}"]`)
    if (section && isTextBox(annotation)) layWordsOver(section, annotation)
    if (section?.matches('.fileAttachmentAnnotation')) openOnClick(section, annotation.file!.filename)
  }
  showIcons(layer)
  dateNotes(layer)
}

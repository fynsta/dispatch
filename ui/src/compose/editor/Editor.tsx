import { Link } from 'lucide-react'
import { baseKeymap, chainCommands } from 'prosemirror-commands'
import { history, redo, undo } from 'prosemirror-history'
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import type { MarkType, Node } from 'prosemirror-model'
import { splitListItem } from 'prosemirror-schema-list'
import { EditorState, Plugin, PluginKey, type Selection, type Transaction } from 'prosemirror-state'
import { isInTable, tableEditing } from 'prosemirror-tables'
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { EDITING } from '../../../../server/keys.ts'
import { URL_PATTERN } from '../../../../server/text/links.ts'
import { t } from '../../i18n'
import { keyOf } from '../../keys'
import { toPosition } from './anchors'
import { EditorTools } from './EditorTools'
import { FORMATS, indentLess, indentMore, splitKeepingAlignment, type Format } from './formats'
import { BARE_ADDRESS, insertingLink, linkAt, linkSelectedAddress, namingLink, settingLink, type LinkRange } from './links'
import { parseMarkdown } from './parseMarkdown'
import { copiedText, fittingSelection, pasteFormattedText, sliceOfText, withTablesAsGrids } from './pasting'
import { asRichText, between, changingTo, written, type RichText } from './richText'
import { schema } from './schema'
import { roomAroundTables, TABLE_COMMANDS, TABLE_KEYS } from './tables'

type Props = {
  value: string
  onChange: (markdown: string) => void
  areaRef?: (area: RichText | null) => void
  onSelect?: (area: RichText) => void
  onKeyDown?: (e: KeyboardEvent, area: RichText) => void
  onFocus?: (area: RichText) => void
  onBlur?: () => void
  onMouseDown?: (e: MouseEvent, area: RichText) => void
  onFiles?: (files: File[], area: RichText) => void
  nameOf?: (url: string) => Promise<string | null>
  imageSrc?: (src: string) => string | undefined
  found?: { ranges: [number, number][]; current: number } | null
  placeholder?: string
  label?: string
  spellCheck?: boolean
  readOnly?: boolean
  tools?: boolean
  after?: ReactNode
}

const { strong, em, strike, code, link } = schema.marks
const { paragraph, heading, blockquote, bullet_list, ordered_list, list_item } = schema.nodes

function markRule(pattern: RegExp, type: MarkType) {
  return new InputRule(pattern, (state, match, start, end) => {
    const inner = match[1]
    const before = match[0].slice(0, match[0].indexOf(inner))
    const innerStart = start + before.length
    const from = innerStart - before.match(/[*_~`]+$/)![0].length
    const tr = state.tr.delete(innerStart + inner.length, end).delete(from, innerStart)
    return tr.addMark(from, from + inner.length, type.create()).removeStoredMark(type)
  })
}

const linkRule = new InputRule(new RegExp(String.raw`(?:^|\s)(${URL_PATTERN})([.,;:!?)\]']*\s)$`), (state, [match, url, after], start, end) => {
  const from = start + match.indexOf(url)
  const to = from + url.length
  if (state.doc.rangeHasMark(from, to, link) || state.doc.rangeHasMark(from, to, code)) return null
  return state.tr.insertText(after, to, end).addMark(from, to, link.create({ href: url }))
})

export const typingRules = inputRules({
  rules: [
    wrappingInputRule(/^\s*([-+*])\s$/, bullet_list),
    wrappingInputRule(/^(\d+)\.\s$/, ordered_list, (match) => ({ order: Number(match[1]) }), (match, node) => node.childCount + node.attrs.order === Number(match[1])),
    wrappingInputRule(/^\s*>\s$/, blockquote),
    textblockTypeInputRule(/^(#{1,3})\s$/, heading, (match) => ({ level: match[1].length })),
    markRule(/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, strong),
    markRule(/(?:^|[^*\w])\*([^*\s](?:[^*]*[^*\s])?)\*$/, em),
    markRule(/(?:^|[^_\p{L}\p{N}])_([^_\s](?:[^_]*[^_\s])?)_$/u, em),
    markRule(/~~([^~\s](?:[^~]*[^~\s])?)~~$/, strike),
    markRule(/`([^`]+)`$/, code),
    linkRule,
  ],
})

const EDITOR_KEYS = {
  'Mod-z': undo,
  'Shift-Mod-z': redo,
  'Mod-y': redo,
  Backspace: undoInputRule,
  Enter: chainCommands(splitListItem(list_item), splitKeepingAlignment),
  'Shift-Enter': splitKeepingAlignment,
  Tab: indentMore,
  'Shift-Tab': indentLess,
}

const findKey = new PluginKey<DecorationSet>('find')
const findMarks = new Plugin<DecorationSet>({
  key: findKey,
  state: { init: () => DecorationSet.empty, apply: (tr, set) => tr.getMeta(findKey) ?? set.map(tr.mapping, tr.doc) },
  props: { decorations: (state) => findKey.getState(state) },
})

const PLUGINS = [typingRules, keymap(TABLE_KEYS), keymap(EDITOR_KEYS), tableEditing(), roomAroundTables, keymap(baseKeymap), history(), findMarks]

const GIVEN = 'given'
const FOCUS_SETTLES_MS = 30

const leftToComposer = new WeakSet<Event>()

const isBlank = ({ childCount, firstChild }: Node) => childCount === 1 && firstChild!.type === paragraph && !firstChild!.content.size

export function Editor(props: Props) {
  const latest = useRef(props)
  latest.current = props
  const mount = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const last = useRef(props.value)
  const beforeFocus = useRef<Selection | null>(null)
  const restoring = useRef<Selection | null>(null)
  const [, redraw] = useState(0)
  const [linking, setLinking] = useState<(LinkRange & { left: number; top: number }) | null>(null)

  useLayoutEffect(() => {
    const view = new EditorView(mount.current!, {
      state: EditorState.create({ doc: parseMarkdown(props.value), plugins: PLUGINS }),
      attributes,
      editable: () => !latest.current.readOnly,
      dispatchTransaction(tr) {
        for (const kept of [beforeFocus, restoring]) if (kept.current && tr.docChanged) kept.current = kept.current.map(tr.doc, tr.mapping)
        view.updateState(view.state.apply(tr))
        if (tr.docChanged && !tr.getMeta(GIVEN)) {
          last.current = written(view.state.doc).markdown
          latest.current.onChange(last.current)
        }
        if (tr.docChanged || tr.selectionSet) latest.current.onSelect?.(area)
        redraw((n) => n + 1)
      },
      handleKeyDown: (view, e) => pressed(view, e, area),
      handlePaste: (view, e) => pasted(view, e, area),
      clipboardTextParser: (text, _, plain) => sliceOfText(text, plain),
      clipboardTextSerializer: copiedText,
      transformPastedHTML: withTablesAsGrids,
      transformPasted: (slice, { state }) => fittingSelection(state, slice),
      nodeViews: { image: ({ attrs: { src, alt } }) => ({ dom: Object.assign(document.createElement('img'), { src: latest.current.imageSrc?.(src) ?? src, alt }) }) },
      handleDOMEvents: {
        focus: (view) => (focused(view, area), false),
        blur: () => (latest.current.onBlur?.(), false),
        mousedown: (_, e) => {
          beforeFocus.current = null
          latest.current.onMouseDown?.(e, area)
          return e.defaultPrevented
        },
        drop: (view, e) => dropped(view, e, area),
      },
    })
    viewRef.current = view
    const area = asRichText(view, show)
    area.addEventListener('keydown', (e) => e.defaultPrevented && !leftToComposer.has(e) && e.stopPropagation())
    latest.current.areaRef?.(area)
    return () => {
      latest.current.areaRef?.(null)
      view.destroy()
      viewRef.current = null
    }
  }, [])

  // ProseMirror only paints its selection after it has seen focus arrive, so in an unfocused window it is kept in `beforeFocus`.
  function show(tr: Transaction) {
    const view = viewRef.current!
    view.dispatch(tr)
    if (document.activeElement === view.dom) view.focus()
    if (!view.dom.classList.contains('ProseMirror-focused')) beforeFocus.current = view.state.selection
  }

  function focused(view: EditorView, area: RichText) {
    if (beforeFocus.current)
      setTimeout(() => {
        const wanted = restoring.current
        restoring.current = null
        if (wanted && viewRef.current === view) view.dispatch(view.state.tr.setSelection(wanted))
      }, FOCUS_SETTLES_MS)
    restoring.current = beforeFocus.current ?? restoring.current
    latest.current.onFocus?.(area)
    beforeFocus.current = null
  }

  function pressed(view: EditorView, e: KeyboardEvent, area: RichText) {
    latest.current.onKeyDown?.(e, area)
    if (e.defaultPrevented) return true
    // ProseMirror marks every Esc and Enter as handled; these belong to the composer (close, send, send later).
    const key = keyOf(e)
    if (e.key === 'Escape' || key?.endsWith('⌘↵')) leftToComposer.add(e)
    if (key === EDITING.link) return openLink(), true
    const command = key && [...Object.values<Format>(FORMATS), ...(isInTable(view.state) ? TABLE_COMMANDS : [])].find(({ keys }) => keys === key)?.command
    if (!command) return false
    command(view.state, view.dispatch, view)
    return true
  }

  function pasted(view: EditorView, e: ClipboardEvent, area: RichText) {
    const data = e.clipboardData
    if (!data) return false
    const html = data.getData?.('text/html') ?? ''
    const plain = data.getData?.('text/plain') ?? ''
    const files = [...(data.files ?? [])]
    const htmlText = html ? (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '') : ''
    if (files.length && !(htmlText + plain).trim() && latest.current.onFiles) return latest.current.onFiles(files, area), true
    const url = plain.trim()
    if (BARE_ADDRESS.test(url) && (!html || htmlText.trim() === url)) return pasteLink(view, url), true
    return pasteFormattedText(view, plain, html)
  }

  function pasteLink(view: EditorView, url: string) {
    const { empty } = view.state.selection
    insertingLink(url)(view.state, view.dispatch)
    if (empty) latest.current.nameOf?.(url).then((name) => name && viewRef.current === view && namingLink(url, name)(view.state, view.dispatch))
  }

  function dropped(view: EditorView, e: DragEvent, area: RichText) {
    const files = [...(e.dataTransfer?.files ?? [])]
    if (!files.length || !latest.current.onFiles) return false
    e.preventDefault()
    e.stopPropagation()
    const at = view.posAtCoords({ left: e.clientX, top: e.clientY })
    if (at) view.dispatch(view.state.tr.setSelection(between(view.state.doc, at.pos, at.pos)))
    latest.current.onFiles(files, area)
    return true
  }

  function attributes({ doc }: EditorState): Record<string, string> {
    const { placeholder = '', label, spellCheck = true, readOnly = false } = latest.current
    return {
      // Not `empty`: the app already uses that class for empty-list placeholders, and it centers them.
      class: isBlank(doc) ? 'rich-text rich-blank' : 'rich-text',
      role: 'textbox',
      'aria-multiline': 'true',
      ...(label && { 'aria-label': label }),
      placeholder,
      spellcheck: String(spellCheck),
      ...(readOnly && { readonly: '', 'aria-readonly': 'true' }),
    }
  }

  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view || props.value === last.current) return
    show(changingTo(props.value, view.state).setMeta(GIVEN, true))
    last.current = props.value
  }, [props.value])

  useEffect(() => {
    viewRef.current?.setProps({ attributes, editable: () => !latest.current.readOnly })
  }, [props.readOnly, props.placeholder, props.spellCheck, props.label])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const { textAnchors } = written(view.state.doc)
    const { ranges = [], current = -1 } = props.found ?? {}
    const decorations = ranges.map(([from, to], i) =>
      Decoration.inline(toPosition(textAnchors, from), toPosition(textAnchors, to), { class: 'find-mark', ...(i === current && { 'data-current': 'true' }) }),
    )
    view.dispatch(view.state.tr.setMeta(findKey, DecorationSet.create(view.state.doc, decorations)))
    view.dom.querySelector('.find-mark[data-current]')?.scrollIntoView({ block: 'nearest' })
  }, [props.found])

  function openLink() {
    const view = viewRef.current
    if (!view || linkSelectedAddress(view.state, view.dispatch)) return
    const range = linkAt(view.state)
    setLinking({ ...range, ...placeBelow(view, range.from) })
  }

  function placeBelow(view: EditorView, pos: number) {
    try {
      const at = view.coordsAtPos(pos)
      const box = frame.current!.getBoundingClientRect()
      return { left: Math.max(0, at.left - box.left), top: at.bottom - box.top + 4 }
    } catch {
      return { left: 0, top: 0 }
    }
  }

  function closeLink() {
    setLinking(null)
    viewRef.current?.focus()
  }

  function setLink(typed: string) {
    const view = viewRef.current
    if (!view || !linking) return
    settingLink(linking, typed)(view.state, view.dispatch)
    closeLink()
  }

  return (
    <div className="rich" ref={frame}>
      {props.tools !== false && <EditorTools view={viewRef.current} readOnly={props.readOnly} onLink={openLink} />}
      <div className="rich-scroll">
        <div className="rich-mount" ref={mount} />
        {props.after}
      </div>
      {linking && <LinkField href={linking.href} left={linking.left} top={linking.top} onLink={setLink} onCancel={closeLink} onBlur={() => setLinking(null)} />}
    </div>
  )
}

type LinkFieldProps = { href: string; left: number; top: number; onLink: (typed: string) => void; onCancel: () => void; onBlur: () => void }

function LinkField({ href, left, top, onLink, onCancel, onBlur }: LinkFieldProps) {
  return (
    <form
      className="rich-link"
      style={{ left, top }}
      aria-label={t('Link')}
      onSubmit={(e) => (e.preventDefault(), onLink(new FormData(e.currentTarget).get('href') as string))}
    >
      <Link size={14} />
      <input
        name="href"
        autoFocus
        defaultValue={href}
        placeholder={t('Address, or nothing for no link')}
        aria-label={t('Address')}
        spellCheck={false}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          e.preventDefault()
          e.stopPropagation()
          onCancel()
        }}
        onBlur={onBlur}
      />
      <kbd>↵</kbd>
    </form>
  )
}

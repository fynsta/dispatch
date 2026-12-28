import { Link } from 'lucide-react'
import { baseKeymap, chainCommands } from 'prosemirror-commands'
import { history, redo, undo } from 'prosemirror-history'
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import type { MarkType, Node } from 'prosemirror-model'
import { splitListItem } from 'prosemirror-schema-list'
import { EditorState, Plugin, PluginKey, type Selection, type Transaction } from 'prosemirror-state'
import { tableEditing } from 'prosemirror-tables'
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { EDITING } from '../../../../server/keys.ts'
import { URL_PATTERN } from '../../../../server/text/links.ts'
import { belowBox, useContextMenu, type MenuPlace } from '../../components/ContextMenu'
import { textOfHtml } from '../../html'
import { t } from '../../i18n'
import { keyOf } from '../../keys'
import { toPosition } from './anchors'
import { EditorTools } from './EditorTools'
import { indentLess, indentMore, splitKeepingAlignment, toolWith, type Tool } from './formats'
import { BARE_ADDRESS, insertingLink, linkAt, linkSelectedAddress, namingLink, settingLink, type LinkRange } from './links'
import { parseMarkdown } from './parseMarkdown'
import { copiedText, fittingSelection, pasteFormattedText, sliceOfText, withTablesAsGrids } from './pasting'
import { asRichText, between, changingTo, written, type RichText } from './richText'
import { schema } from './schema'
import { roomAroundTables, TABLE_KEYS } from './tables'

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
  found?: Found | null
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

type Found = { ranges: [number, number][]; current: number }

function markingFound({ doc, tr }: EditorState, { ranges, current }: Found) {
  const { textAnchors } = written(doc)
  const marks = ranges.map(([from, to], i) =>
    Decoration.inline(toPosition(textAnchors, from), toPosition(textAnchors, to), { class: 'find-mark', ...(i === current && { 'data-current': 'true' }) }),
  )
  return tr.setMeta(findKey, DecorationSet.create(doc, marks))
}

const PLUGINS = [typingRules, keymap(TABLE_KEYS), keymap(EDITOR_KEYS), tableEditing(), roomAroundTables, keymap(baseKeymap), history(), findMarks]

const GIVEN = 'given'
const FOCUS_SETTLES_MS = 30

const leftToComposer = new WeakSet<Event>()

const isBlank = ({ childCount, firstChild }: Node) => childCount === 1 && firstChild!.type === paragraph && !firstChild!.content.size

function belowSelection(view: EditorView) {
  view.dispatch(view.state.tr.scrollIntoView())
  const { from, to } = view.state.selection
  const { left, bottom } = view.coordsAtPos(to)
  return belowBox({ left, bottom, top: view.coordsAtPos(from).top })
}

export function Editor(props: Props) {
  const latest = useRef(props)
  latest.current = props
  const mount = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const last = useRef(props.value)
  const beforeFocus = useRef<Selection | null>(null)
  const restoring = useRef<Selection | null>(null)
  const [state, setState] = useState<EditorState | null>(null)
  const [linking, setLinking] = useState<(LinkRange & { left: number; top: number }) | null>(null)
  const menu = useContextMenu({ withKeys: true })

  useLayoutEffect(() => {
    const view = new EditorView(mount.current!, {
      state: EditorState.create({ doc: parseMarkdown(props.value), plugins: PLUGINS }),
      attributes,
      editable,
      dispatchTransaction(tr) {
        for (const kept of [beforeFocus, restoring]) if (kept.current && tr.docChanged) kept.current = kept.current.map(tr.doc, tr.mapping)
        view.updateState(view.state.apply(tr))
        if (tr.docChanged && !tr.getMeta(GIVEN)) {
          last.current = written(view.state.doc).markdown
          latest.current.onChange(last.current)
        }
        if (tr.docChanged || tr.selectionSet) latest.current.onSelect?.(area)
        setState(view.state)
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
    setState(view.state)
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
    const tool = toolWith(key, view.state)
    if (tool) use(tool)
    return Boolean(tool)
  }

  function use(tool: Tool, place?: MenuPlace) {
    const view = viewRef.current
    if (!view?.editable) return
    if (Array.isArray(tool)) {
      const items = tool.map(({ label, command, ...shown }) => ({ ...shown, id: label, label: t(label), group: '', run: () => use(command) }))
      menu.openAt(place ?? belowSelection(view), items)
    } else {
      tool(view.state, view.dispatch, view)
      view.focus()
    }
  }

  function pasted(view: EditorView, e: ClipboardEvent, area: RichText) {
    const data = e.clipboardData
    if (!data) return false
    const html = data.getData('text/html')
    const plain = data.getData('text/plain')
    const url = plain.trim()
    const words = textOfHtml(html).trim()
    if (data.files.length && !words && !url && latest.current.onFiles) return latest.current.onFiles([...data.files], area), true
    if (BARE_ADDRESS.test(url) && (!html || words === url)) return pasteLink(view, url), true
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

  const editable = () => !latest.current.readOnly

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
    viewRef.current?.setProps({ attributes, editable })
  }, [props.readOnly, props.placeholder, props.spellCheck, props.label])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch(markingFound(view.state, props.found ?? { ranges: [], current: -1 }))
    view.dom.querySelector('.find-mark[data-current]')?.scrollIntoView({ block: 'nearest' })
  }, [props.found])

  function openLink() {
    const view = viewRef.current
    if (!view?.editable || linkSelectedAddress(view.state, view.dispatch)) return
    const range = linkAt(view.state)
    const { left, bottom } = view.coordsAtPos(range.from)
    const box = frame.current!.getBoundingClientRect()
    setLinking({ ...range, left: Math.max(0, left - box.left), top: bottom - box.top + 4 })
  }

  return (
    <div className="rich" ref={frame}>
      {props.tools !== false && state && <EditorTools state={state} onUse={use} onLink={openLink} />}
      <div className="rich-scroll">
        <div className="rich-mount" ref={mount} />
        {props.after}
      </div>
      {linking && (
        <LinkField
          {...linking}
          onLink={(typed) => (setLinking(null), use(settingLink(linking, typed)))}
          onCancel={() => (setLinking(null), viewRef.current?.focus())}
          onBlur={() => setLinking(null)}
        />
      )}
      {menu.menu}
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

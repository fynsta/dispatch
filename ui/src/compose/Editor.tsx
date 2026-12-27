import { AlignCenter, AlignLeft, AlignRight, Baseline, Bold, Code, Heading, IndentDecrease, IndentIncrease, Italic, Link, List, ListOrdered, Redo2, Strikethrough, Table, TextQuote, Underline, Undo2 } from 'lucide-react'
import { baseKeymap, chainCommands, setBlockType, toggleMark, wrapIn } from 'prosemirror-commands'
import { closeHistory, history, redo, redoDepth, undo, undoDepth } from 'prosemirror-history'
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import { Fragment, Slice, type Mark, type MarkType, type Node, type NodeType } from 'prosemirror-model'
import { liftListItem, sinkListItem, splitListItem, wrapInList } from 'prosemirror-schema-list'
import { EditorState, Plugin, PluginKey, TextSelection, type Command, type Selection, type Transaction } from 'prosemirror-state'
import { CellSelection, isInTable, tableEditing } from 'prosemirror-tables'
import { liftTarget, ReplaceStep } from 'prosemirror-transform'
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view'
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { fittingAt, linkTarget, withoutTags } from '../../../server/mail/markdown.ts'
import { shownTextColor, TEXT_COLORS } from '../../../server/mail/textcolors.ts'
import { URL_PATTERN } from '../../../server/text/links.ts'
import { t } from '../i18n'
import { keyOf } from '../keys'
import { EDITING } from '../../../server/keys.ts'
import { clamp } from '../../../server/numbers.ts'
import { Action, type ActionProps } from '../components/Action'
import { below, useContextMenu } from '../components/ContextMenu'
import type { Command as MenuItem } from '../components/Palette'
import { BARE, looksLikeMarkdown, normalized, onlyShowsText, parseMarkdown, schema, serialize, sliceOfMarkdown, tableOf, toOffset, toPosition, type Edit, type Written } from './rich'
import { alignAt, aligning, ALIGNMENTS, colorAt, coloring, keepingAlignment, splitAligned } from './styling'
import { fittingSelection, gridsIn, insertTable, roomAroundTables, TABLE_COMMANDS, TABLE_KEYS, tabbedRows, tableIn } from './tables'

export type RichText = HTMLElement & {
  value: string
  readonly selectionStart: number
  readonly selectionEnd: number
  setSelectionRange(from: number, to: number): void
  apply(edit: Edit): string
  readonly text: string
  readonly textSelection: [number, number]
  selectText(from: number, to: number): void
  replaceText(edits: { from: number; to: number; insert: string }[]): void
}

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

const { strong, em, underline, strike, code, link } = schema.marks
const { paragraph, heading, blockquote, bullet_list, ordered_list, list_item } = schema.nodes

const writtenOf = new WeakMap<Node, Written>()
function written(doc: Node) {
  let known = writtenOf.get(doc)
  if (!known) writtenOf.set(doc, (known = serialize(doc)))
  return known
}

const lineOf = (text: string) => paragraph.create(null, text ? schema.text(text) : null)

function formattedIn(text: string) {
  const rows = tabbedRows(text)
  if (rows) return new Slice(Fragment.from(tableOf(false, rows.map((row) => row.map((cell) => [lineOf(cell)])))), 0, 0)
  return looksLikeMarkdown(text) ? sliceOfMarkdown(text) : null
}

const between = (doc: Node, from: number, to: number) => {
  const size = doc.content.size
  return TextSelection.between(doc.resolve(clamp(from, 0, size)), doc.resolve(clamp(to, 0, size)))
}

function markActive(state: EditorState, type: MarkType) {
  const { from, to, empty, $from } = state.selection
  if (empty) return Boolean(type.isInSet(state.storedMarks ?? $from.marks()))
  return state.doc.rangeHasMark(from, to, type)
}

function around(state: EditorState, ...types: NodeType[]) {
  const { $from } = state.selection
  for (let d = $from.depth; d > 0; d--) if (types.includes($from.node(d).type)) return d
  return -1
}

const toggleList =
  (type: NodeType): Command =>
  (state, dispatch) => {
    const depth = around(state, bullet_list, ordered_list)
    if (depth < 0) return wrapInList(type)(state, dispatch)
    const list = state.selection.$from.node(depth)
    if (list.type === type) return liftListItem(list_item)(state, dispatch)
    dispatch?.(state.tr.setNodeMarkup(state.selection.$from.before(depth), type, type === ordered_list ? { order: 1 } : null))
    return true
  }

const toggleQuote: Command = (state, dispatch) => {
  if (around(state, blockquote) < 0) return wrapIn(blockquote)(state, dispatch)
  const { $from, $to } = state.selection
  const range = $from.blockRange($to, (node) => node.type === blockquote)
  const target = range && liftTarget(range)
  if (target == null || !range) return false
  dispatch?.(state.tr.lift(range, target))
  return true
}

const toggleHeading: Command = (state, dispatch) => {
  const align = alignAt(state)
  return state.selection.$from.parent.type === heading ? setBlockType(paragraph, { align })(state, dispatch) : setBlockType(heading, { level: 1, align })(state, dispatch)
}

function markRule(pattern: RegExp, type: MarkType) {
  return new InputRule(pattern, (state, match, start, end) => {
    const inner = match[1]
    const lead = match[0].indexOf(inner)
    const from = start + lead - match[0].slice(0, lead).match(/[*_~`]+$/)![0].length
    const at = start + lead
    const tr = state.tr.delete(at + inner.length, end).delete(from, at)
    return tr.addMark(from, from + inner.length, type.create()).removeStoredMark(type)
  })
}

const autolink = new InputRule(new RegExp(String.raw`(?:^|\s)(${URL_PATTERN})[.,;:!?)\]']*\s$`), (state, match, start, end) => {
  const url = match[1]
  const at = start + match[0].indexOf(url)
  if (state.doc.rangeHasMark(at, at + url.length, link) || state.doc.rangeHasMark(at, at + url.length, code)) return null
  return state.tr.insertText(match[0].slice(match[0].indexOf(url) + url.length), at + url.length, end).addMark(at, at + url.length, link.create({ href: url }))
})

export const rules = inputRules({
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
    autolink,
  ],
})

const FORMATS: Record<string, Command> = {
  [EDITING.bold]: toggleMark(strong),
  [EDITING.italic]: toggleMark(em),
  [EDITING.underline]: toggleMark(underline),
  [EDITING.strike]: toggleMark(strike),
  [EDITING.code]: toggleMark(code),
  [EDITING.bullets]: toggleList(bullet_list),
  [EDITING.numbers]: toggleList(ordered_list),
  [EDITING.quote]: toggleQuote,
}

const keys = keymap({
  'Mod-z': undo,
  'Shift-Mod-z': redo,
  'Mod-y': redo,
  Backspace: undoInputRule,
  Enter: chainCommands(splitListItem(list_item), splitAligned),
  'Shift-Enter': splitAligned,
  Tab: sinkListItem(list_item),
  'Shift-Tab': liftListItem(list_item),
})

const leftToComposer = new WeakSet<Event>()

const findKey = new PluginKey<DecorationSet>('find')
const finding = new Plugin<DecorationSet>({
  key: findKey,
  state: { init: () => DecorationSet.empty, apply: (tr, set) => tr.getMeta(findKey) ?? set.map(tr.mapping, tr.doc) },
  props: { decorations: (state) => findKey.getState(state) },
})

const ADDRESS = /^(?:https?:\/\/|mailto:|www\.)\S+$/i

type Linking = { from: number; to: number; href: string; left: number; top: number }

export function Editor(props: Props) {
  const latest = useRef(props)
  latest.current = props
  const mount = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const last = useRef(props.value)
  const [, redraw] = useState(0)
  const [linking, setLinking] = useState<Linking | null>(null)

  useLayoutEffect(() => {
    let waiting: Selection | null = null
    let restoring: Selection | null = null
    const view: EditorView = new EditorView(mount.current!, {
      state: EditorState.create({ doc: parseMarkdown(props.value), plugins: [rules, keymap(TABLE_KEYS), keys, tableEditing(), roomAroundTables, keymap(baseKeymap), history(), finding] }),
      attributes: attributes,
      editable: () => !latest.current.readOnly,
      dispatchTransaction(tr: Transaction) {
        if (waiting && tr.docChanged) waiting = waiting.map(tr.doc, tr.mapping)
        if (restoring && tr.docChanged) restoring = restoring.map(tr.doc, tr.mapping)
        view.updateState(view.state.apply(tr))
        if (tr.docChanged) {
          const markdown = written(view.state.doc).markdown
          if (!tr.getMeta('given')) {
            last.current = markdown
            latest.current.onChange(markdown)
          }
        }
        if (tr.docChanged || tr.selectionSet) latest.current.onSelect?.(area)
        redraw((n) => n + 1)
      },
      handleKeyDown(view, e) {
        latest.current.onKeyDown?.(e, area)
        if (e.defaultPrevented) return true
        // ProseMirror marks every Esc and Enter as handled; these belong to the composer (close, send, send later).
        const key = keyOf(e)
        if (e.key === 'Escape' || key?.endsWith('⌘↵')) leftToComposer.add(e)
        if (key === EDITING.link) return openLink(), true
        const command = key && (FORMATS[key] ?? (isInTable(view.state) && TABLE_COMMANDS.find((c) => c.keys === key)?.command))
        if (!command) return false
        command(view.state, view.dispatch, view)
        return true
      },
      handlePaste: paste,
      clipboardTextParser(text, _, plain) {
        const formatted = plain ? null : formattedIn(text)
        if (formatted) return formatted
        const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')
        return new Slice(Fragment.from(lines.map(lineOf)), 1, 1)
      },
      clipboardTextSerializer(slice) {
        const table = tableIn(slice)
        if (table) return serialize(schema.node('doc', null, table)).text
        try {
          return withoutTags(serialize(schema.node('doc', null, slice.content.firstChild?.isInline ? paragraph.create(null, slice.content) : slice.content)).markdown)
        } catch {
          return slice.content.textBetween(0, slice.content.size, '\n')
        }
      },
      transformPastedHTML: gridsIn,
      transformPasted: (slice, { state }) => keepingAlignment(state, fittingSelection(state, normalized(slice))),
      nodeViews: {
        image(node) {
          const img = document.createElement('img')
          img.src = latest.current.imageSrc?.(node.attrs.src) ?? node.attrs.src
          img.alt = node.attrs.alt
          return { dom: img }
        },
      },
      handleDOMEvents: {
        focus: () => {
          if (waiting)
            setTimeout(() => {
              const wanted = restoring
              restoring = null
              if (wanted && viewRef.current === view) view.dispatch(view.state.tr.setSelection(wanted))
            }, 30)
          restoring = waiting ?? restoring
          latest.current.onFocus?.(area)
          waiting = null
          return false
        },
        blur: () => (latest.current.onBlur?.(), false),
        mousedown: (_, e) => {
          waiting = null
          latest.current.onMouseDown?.(e, area)
          return e.defaultPrevented
        },
        drop(view, e) {
          const files = [...(e.dataTransfer?.files ?? [])]
          if (!files.length || !latest.current.onFiles) return false
          e.preventDefault()
          e.stopPropagation()
          const at = view.posAtCoords({ left: e.clientX, top: e.clientY })
          if (at) view.dispatch(view.state.tr.setSelection(between(view.state.doc, at.pos, at.pos)))
          latest.current.onFiles(files, area)
          return true
        },
      },
    })
    viewRef.current = view
    const area = view.dom as RichText
    // ProseMirror only paints its selection after it has seen focus arrive, so in an unfocused window it is kept in `waiting`.
    const shown = (tr: Transaction) => {
      view.dispatch(tr)
      if (document.activeElement === area) view.focus()
      if (!area.classList.contains('ProseMirror-focused')) waiting = view.state.selection
    }
    area.addEventListener('keydown', (e) => e.defaultPrevented && !leftToComposer.has(e) && e.stopPropagation())

    function replace(markdown: string, given: boolean, select?: [number, number]) {
      const next = parseMarkdown(markdown)
      const { doc } = view.state
      let tr = view.state.tr
      const start = doc.content.findDiffStart(next.content)
      if (start != null) {
        let { a: endA, b: endB } = doc.content.findDiffEnd(next.content)!
        const overlap = start - Math.min(endA, endB)
        if (overlap > 0) ((endA += overlap), (endB += overlap))
        tr = tr.step(new ReplaceStep(start, endA, next.slice(start, endB)))
      }
      if (select) {
        const { anchors } = written(tr.doc)
        tr = tr.setSelection(between(tr.doc, toPosition(anchors, select[0]), toPosition(anchors, select[1])))
      }
      if (given) tr.setMeta('given', true)
      shown(tr)
      if (given) last.current = markdown
    }
    ;(area as unknown as { replace: typeof replace }).replace = replace

    const selected = (anchors: Written['anchors'], which: 'from' | 'to') => {
      const { selection } = view.state
      if (selection instanceof CellSelection) return toOffset(anchors, selection.to)
      return toOffset(anchors, selection[which], which === 'from' && !selection.empty)
    }
    let set: string | null = null
    const take = () => {
      if (set === null) return
      const markdown = set
      set = null
      replace(markdown, false, [markdown.length, markdown.length])
    }
    area.addEventListener('input', take)
    area.addEventListener('change', take)
    Object.defineProperties(area, {
      value: {
        get: () => set ?? written(view.state.doc).markdown,
        set: (markdown: string) => void (set = markdown),
      },
      selectionStart: { get: () => selected(written(view.state.doc).anchors, 'from') },
      selectionEnd: { get: () => selected(written(view.state.doc).anchors, 'to') },
      setSelectionRange: {
        value(from: number, to: number) {
          const { doc } = view.state
          const { anchors } = written(doc)
          shown(view.state.tr.setSelection(between(doc, toPosition(anchors, from), toPosition(anchors, to))))
        },
      },
      apply: {
        value({ from, to, insert }: Edit) {
          const before = area.value.slice(0, from)
          const fitting = fittingAt(before, insert)
          const end = from + fitting.length
          replace(before + fitting + area.value.slice(to), false, [end, end])
          return fitting
        },
      },
      text: { get: () => written(view.state.doc).text },
      textSelection: { get: () => [selected(written(view.state.doc).plain, 'from'), selected(written(view.state.doc).plain, 'to')] },
      selectText: {
        value(from: number, to: number) {
          const { doc } = view.state
          const { plain } = written(doc)
          shown(view.state.tr.setSelection(between(doc, toPosition(plain, from), toPosition(plain, to))))
        },
      },
      replaceText: {
        value(edits: { from: number; to: number; insert: string }[]) {
          if (!edits.length) return
          const { plain } = written(view.state.doc)
          const tr = view.state.tr
          for (const { from, to, insert } of [...edits].sort((a, b) => b.from - a.from)) {
            const [start, end] = [toPosition(plain, from), toPosition(plain, to)]
            if (insert) tr.replaceWith(start, end, schema.text(insert, tr.doc.resolve(start).marksAcross(tr.doc.resolve(end)) ?? tr.doc.resolve(start).marks()))
            else tr.delete(start, end)
          }
          const first = edits.reduce((a, b) => (b.from < a.from ? b : a))
          const at = toPosition(plain, first.from) + first.insert.length
          shown(tr.setSelection(between(tr.doc, at, at)))
        },
      },
    })
    latest.current.areaRef?.(area)
    return () => {
      latest.current.areaRef?.(null)
      view.destroy()
      viewRef.current = null
    }
  }, [])

  function attributes(state: EditorState): Record<string, string> {
    const { placeholder = '', label, spellCheck = true, readOnly = false } = latest.current
    const empty = state.doc.childCount === 1 && state.doc.firstChild!.type === paragraph && !state.doc.firstChild!.content.size
    return {
      // Not `empty`: the app already uses that class for empty-list placeholders, and it centers them.
      class: empty ? 'rich-text rich-blank' : 'rich-text',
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
    ;(view.dom as unknown as { replace: (markdown: string, given: boolean) => void }).replace(props.value, true)
  }, [props.value])

  useEffect(() => {
    viewRef.current?.setProps({ attributes, editable: () => !latest.current.readOnly })
  }, [props.readOnly, props.placeholder, props.spellCheck, props.label])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const { plain } = written(view.state.doc)
    const { ranges = [], current = -1 } = props.found ?? {}
    const decorations = ranges.map(([from, to], i) =>
      Decoration.inline(toPosition(plain, from), toPosition(plain, to), i === current ? { class: 'find-mark', 'data-current': 'true' } : { class: 'find-mark' }),
    )
    view.dispatch(view.state.tr.setMeta(findKey, DecorationSet.create(view.state.doc, decorations)))
    view.dom.querySelector('.find-mark[data-current]')?.scrollIntoView({ block: 'nearest' })
  }, [props.found])

  function paste(view: EditorView, e: ClipboardEvent) {
    const data = e.clipboardData
    if (!data) return false
    const html = data.getData?.('text/html') ?? ''
    const plain = data.getData?.('text/plain') ?? ''
    const files = [...(data.files ?? [])]
    const htmlText = html ? (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '') : ''
    if (files.length && !(htmlText + plain).trim() && latest.current.onFiles) return latest.current.onFiles(files, view.dom as RichText), true
    const url = plain.trim()
    if (BARE.test(url) && (!html || htmlText.trim() === url)) return pasteLink(view, url), true
    const formatted = html && onlyShowsText(html) ? formattedIn(plain) : null
    if (!formatted) return false
    const slice = fittingSelection(view.state, formatted)
    const filled = view.someProp('handlePaste', (handle) => handle(view, new Event('paste') as ClipboardEvent, slice))
    if (!filled) view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView())
    return true
  }

  function pasteLink(view: EditorView, url: string) {
    const { from, to, empty } = view.state.selection
    const mark = link.create({ href: url })
    if (!empty) return view.dispatch(view.state.tr.addMark(from, to, mark))
    view.dispatch(view.state.tr.replaceWith(from, to, schema.text(url, [...view.state.selection.$from.marks().filter((m) => m.type !== link), mark])).scrollIntoView())
    latest.current.nameOf?.(url).then((name) => {
      if (!name || viewRef.current !== view) return
      let at = -1
      let marks: readonly Mark[] = []
      view.state.doc.descendants((node, pos) => {
        if (at >= 0 || !node.isText || node.text !== url || !node.marks.some((m) => m.type === link && m.attrs.href === url)) return
        at = pos
        marks = node.marks
      })
      if (at >= 0) view.dispatch(closeHistory(view.state.tr.replaceWith(at, at + url.length, schema.text(name, marks))))
    })
  }

  function openLink() {
    const view = viewRef.current
    if (!view) return
    const { state } = view
    const { from, to, empty, $from } = state.selection
    const existing = link.isInSet($from.marks()) ?? link.isInSet($from.nodeAfter?.marks ?? [])
    const selected = state.doc.textBetween(from, to, ' ').trim()
    const target = ADDRESS.test(selected) && linkTarget(selected)
    if (!empty && !existing && target) return view.dispatch(state.tr.addMark(from, to, link.create({ href: target })))
    let range = { from, to }
    if (existing && empty) {
      const { parent, parentOffset } = $from
      const start = $from.start()
      let begin = parentOffset
      let end = parentOffset
      parent.forEach((child, offset) => {
        if (!existing.isInSet(child.marks)) return
        if (offset <= parentOffset && offset + child.nodeSize >= parentOffset) {
          begin = Math.min(begin, offset)
          end = Math.max(end, offset + child.nodeSize)
        }
      })
      range = { from: start + begin, to: start + end }
    }
    let left = 0
    let top = 0
    try {
      const at = view.coordsAtPos(range.from)
      const box = frame.current!.getBoundingClientRect()
      left = Math.max(0, at.left - box.left)
      top = at.bottom - box.top + 4
    } catch {
    }
    setLinking({ ...range, href: existing?.attrs.href ?? '', left, top })
  }

  function setLink(href: string) {
    const view = viewRef.current
    if (!view || !linking) return
    const { from, to } = linking
    const address = linkTarget(href)
    let tr = view.state.tr
    if (!address) tr = tr.removeMark(from, to, link)
    else if (from === to) tr = tr.insertText(address, from).addMark(from, from + address.length, link.create({ href: address }))
    else tr = tr.removeMark(from, to, link).addMark(from, to, link.create({ href: address }))
    view.dispatch(tr)
    setLinking(null)
    view.focus()
  }

  const view = viewRef.current
  const run = (command: Command) => () => {
    if (!view || props.readOnly) return
    command(view.state, view.dispatch, view)
    view.focus()
  }
  const state = view?.state
  const inTable = Boolean(state && isInTable(state))
  const color = state && colorAt(state)
  const align = state && alignAt(state)
  const toolMenu = useContextMenu({ withKeys: true })
  const opening = (items: () => MenuItem[]) => (e: ReactMouseEvent) => {
    if (props.readOnly) return
    const { x, y } = below(e.currentTarget)
    toolMenu.openAt(x, y, items())
  }
  const openTableMenu = opening(() => TABLE_COMMANDS.map(({ label, keys, command }) => ({ id: label, label: t(label), keys, group: '', run: run(command) })))
  const openColors = opening(() => [
    ...TEXT_COLORS.map(({ id, name, shown }) => ({ id, label: t(name), group: '', swatch: shown, checked: color === id, run: run(coloring(id)) })),
    { id: 'none', label: t('No color'), group: '', swatch: null, checked: !color, run: run(coloring(null)) },
  ])
  const openAlignments = opening(() => ALIGNMENTS.map(({ align: to, label }) => ({ id: label, label: t(label), group: '', checked: align === to, run: run(aligning(to)) })))
  const AlignIcon = align === 'center' ? AlignCenter : align === 'right' ? AlignRight : AlignLeft
  const inList = (type: NodeType) => {
    const depth = state ? around(state, bullet_list, ordered_list) : -1
    return depth >= 0 && state!.selection.$from.node(depth).type === type
  }

  return (
    <div className="rich" ref={frame}>
      {props.tools !== false && (
      <div className="rich-tools" role="toolbar" aria-label={t('Formatting')}>
        <Tool icon={<Bold size={15} />} label={t('Bold')} keys={EDITING.bold} active={state && markActive(state, strong)} onClick={run(FORMATS[EDITING.bold])} />
        <Tool icon={<Italic size={15} />} label={t('Italic')} keys={EDITING.italic} active={state && markActive(state, em)} onClick={run(FORMATS[EDITING.italic])} />
        <Tool icon={<Underline size={15} />} label={t('Underline')} keys={EDITING.underline} active={state && markActive(state, underline)} onClick={run(FORMATS[EDITING.underline])} />
        <Tool icon={<Strikethrough size={15} />} label={t('Strikethrough')} keys={EDITING.strike} active={state && markActive(state, strike)} onClick={run(FORMATS[EDITING.strike])} />
        <Tool icon={<Baseline size={15} color={color ? shownTextColor(color) : 'currentColor'} />} label={t('Text color')} active={Boolean(color)} aria-haspopup="menu" onClick={openColors} />
        <Tool icon={<Code size={15} />} label={t('Code')} keys={EDITING.code} active={state && markActive(state, code)} onClick={run(FORMATS[EDITING.code])} />
        <Tool icon={<Link size={15} />} label={t('Link')} keys={EDITING.link} active={state && markActive(state, link)} onClick={() => !props.readOnly && openLink()} />
        <span className="rich-gap" />
        <Tool icon={<Heading size={15} />} label={t('Heading')} active={state?.selection.$from.parent.type === heading} onClick={run(toggleHeading)} />
        <Tool icon={<TextQuote size={15} />} label={t('Quote')} keys={EDITING.quote} active={state && around(state, blockquote) >= 0} onClick={run(FORMATS[EDITING.quote])} />
        <Tool icon={<List size={15} />} label={t('Bulleted list')} keys={EDITING.bullets} active={inList(bullet_list)} onClick={run(FORMATS[EDITING.bullets])} />
        <Tool icon={<ListOrdered size={15} />} label={t('Numbered list')} keys={EDITING.numbers} active={inList(ordered_list)} onClick={run(FORMATS[EDITING.numbers])} />
        <Tool icon={<Table size={15} />} label={t('Table', undefined, 'writing')} active={inTable} aria-haspopup={inTable ? 'menu' : undefined} onClick={inTable ? openTableMenu : run(insertTable)} />
        <Tool icon={<AlignIcon size={15} />} label={t('Alignment')} active={Boolean(align)} aria-haspopup="menu" onClick={openAlignments} />
        <Tool icon={<IndentDecrease size={15} />} label={t('Less indented')} keys="⇧Tab" disabled={!state || !liftListItem(list_item)(state)} onClick={run(liftListItem(list_item))} />
        <Tool icon={<IndentIncrease size={15} />} label={t('More indented')} keys="Tab" disabled={!state || !sinkListItem(list_item)(state)} onClick={run(sinkListItem(list_item))} />
        <span className="rich-gap" />
        <Tool icon={<Undo2 size={15} />} label={t('Undo')} keys="⌘Z" disabled={!state || !undoDepth(state)} onClick={run(undo)} />
        <Tool icon={<Redo2 size={15} />} label={t('Redo')} keys="⇧⌘Z" disabled={!state || !redoDepth(state)} onClick={run(redo)} />
      </div>
      )}
      <div className="rich-scroll">
        <div className="rich-mount" ref={mount} />
        {props.after}
      </div>
      {toolMenu.menu}
      {linking && (
        <form
          className="rich-link"
          style={{ left: linking.left, top: linking.top }}
          aria-label={t('Link')}
          onSubmit={(e) => (e.preventDefault(), setLink(new FormData(e.currentTarget).get('href') as string))}
        >
          <Link size={14} />
          <input
            name="href"
            autoFocus
            defaultValue={linking.href}
            placeholder={t('Address, or nothing for no link')}
            aria-label={t('Address')}
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return
              e.preventDefault()
              e.stopPropagation()
              setLinking(null)
              viewRef.current?.focus()
            }}
            onBlur={() => setLinking(null)}
          />
          <kbd>↵</kbd>
        </form>
      )}
    </div>
  )
}

const Tool = ({ active, ...action }: ActionProps & { active?: boolean }) => <Action className="small" aria-pressed={active} onMouseDown={(e) => e.preventDefault()} {...action} />

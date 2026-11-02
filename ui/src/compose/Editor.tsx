/*
 * The composer's WYSIWYG editor (ProseMirror). It holds the Markdown the message is sent with (rich.ts) but shows it
 * formatted. Its element mimics a textarea, using offsets in that Markdown (`RichText`), so code that edits by offset
 * (dictation, snippets, Write with AI) works on it unchanged.
 */
import { Bold, Code, Heading, IndentDecrease, IndentIncrease, Italic, Link, List, ListOrdered, Redo2, Strikethrough, TextQuote, Undo2 } from 'lucide-react'
import { baseKeymap, setBlockType, splitBlock, toggleMark, wrapIn } from 'prosemirror-commands'
import { closeHistory, history, redo, redoDepth, undo, undoDepth } from 'prosemirror-history'
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import { Fragment, Slice, type Mark, type MarkType, type Node, type NodeType } from 'prosemirror-model'
import { liftListItem, sinkListItem, splitListItem, wrapInList } from 'prosemirror-schema-list'
import { EditorState, Plugin, PluginKey, TextSelection, type Command, type Selection, type Transaction } from 'prosemirror-state'
import { liftTarget } from 'prosemirror-transform'
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '../i18n'
import { shown as keysShown, titled } from '../keys'
import { looksLikeMarkdown, normalized, onlyShowsText, parseMarkdown, schema, serialize, sliceOfMarkdown, toOffset, toPosition, type Edit, type Written } from './rich'

/** The editor's element: behaves like a textarea, with offsets into the Markdown it holds. */
export type RichText = HTMLElement & {
  /** The Markdown. Setting it replaces everything, applied on the next input or change event (as a textarea's value reaches React). */
  value: string
  readonly selectionStart: number
  readonly selectionEnd: number
  setSelectionRange(from: number, to: number): void
  /** Edits the Markdown through the editor so ⌘Z undoes it. */
  apply(edit: Edit): void
  /** The displayed text (what find searches) and offsets into it. */
  readonly text: string
  readonly textSelection: [number, number]
  selectText(from: number, to: number): void
  /** Replaces ranges of the displayed text in one change, keeping each range's formatting. */
  replaceText(edits: { from: number; to: number; insert: string }[]): void
}

type Props = {
  value: string
  onChange: (markdown: string) => void
  /** Called with the element once mounted, and null on unmount. */
  areaRef?: (area: RichText | null) => void
  /** Called after the text or selection changes. */
  onSelect?: (area: RichText) => void
  /** Called before the editor's own key handling; preventing the default skips it. */
  onKeyDown?: (e: KeyboardEvent, area: RichText) => void
  onFocus?: (area: RichText) => void
  onBlur?: () => void
  /** Preventing the default stops the editor from placing the caret. */
  onMouseDown?: (e: MouseEvent, area: RichText) => void
  /** Files pasted or dropped into the text, to be inserted at the caret. */
  onFiles?: (files: File[], area: RichText) => void
  /** Resolves the title of a shared document for a URL pasted alone; the title then replaces the URL text. */
  nameOf?: (url: string) => Promise<string | null>
  /** Maps an image src (such as cid:) to a displayable URL. */
  imageSrc?: (src: string) => string | undefined
  /** Find matches (offsets in the displayed text) and the index of the current one. */
  found?: { ranges: [number, number][]; current: number } | null
  placeholder?: string
  label?: string
  spellCheck?: boolean
  readOnly?: boolean
  /** Whether the toolbar shows; its shortcuts format either way. */
  tools?: boolean
  /** Content below the text, scrolling with it. */
  after?: ReactNode
}

const { strong, em, strike, code, link } = schema.marks
const { paragraph, heading, blockquote, bullet_list, ordered_list, list_item } = schema.nodes

// Serialized Markdown per document, computed once.
const writtenOf = new WeakMap<Node, Written>()
function written(doc: Node) {
  let known = writtenOf.get(doc)
  if (!known) writtenOf.set(doc, (known = serialize(doc)))
  return known
}

/** A text selection from `from` to `to`, clamped to the document. */
const between = (doc: Node, from: number, to: number) => {
  const size = doc.content.size
  const clamp = (n: number) => Math.max(0, Math.min(size, n))
  return TextSelection.between(doc.resolve(clamp(from)), doc.resolve(clamp(to)))
}

/** Whether the mark is on the selection, or will apply to the next typed text when the selection is empty. */
function markActive(state: EditorState, type: MarkType) {
  const { from, to, empty, $from } = state.selection
  if (empty) return Boolean(type.isInSet(state.storedMarks ?? $from.marks()))
  return state.doc.rangeHasMark(from, to, type)
}

/** Depth of the innermost block around the selection with one of `types`; -1 if none. */
function around(state: EditorState, ...types: NodeType[]) {
  const { $from } = state.selection
  for (let d = $from.depth; d > 0; d--) if (types.includes($from.node(d).type)) return d
  return -1
}

/** Wraps in a list of `type`; outside a list creates one, in a list of the same type removes it, in the other kind converts it. */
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

const toggleHeading: Command = (state, dispatch) =>
  state.selection.$from.parent.type === heading ? setBlockType(paragraph)(state, dispatch) : setBlockType(heading, { level: 1 })(state, dispatch)

/** Input rule turning typed `**so**` (and similar) into a mark on the inner text. */
function markRule(pattern: RegExp, type: MarkType) {
  return new InputRule(pattern, (state, match, start, end) => {
    const inner = match[1]
    const lead = match[0].indexOf(inner)
    // The match may begin with a character before the opening marker (such as a space), which is kept.
    const from = start + lead - match[0].slice(0, lead).match(/[*_~`]+$/)![0].length
    const at = start + lead
    const tr = state.tr.delete(at + inner.length, end).delete(from, at)
    return tr.addMark(from, from + inner.length, type.create()).removeStoredMark(type)
  })
}

/** Turns a URL followed by a space into a link. */
const autolink = new InputRule(/(?:^|\s)(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'])[.,;:!?)\]']*\s$/, (state, match, start, end) => {
  const url = match[1]
  const at = start + match[0].indexOf(url)
  if (state.doc.rangeHasMark(at, at + url.length, link) || state.doc.rangeHasMark(at, at + url.length, code)) return null
  return state.tr.insertText(match[0].slice(match[0].indexOf(url) + url.length), at + url.length, end).addMark(at, at + url.length, link.create({ href: url }))
})

/** Input rules converting typed Markdown syntax into formatting. */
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

const keys = keymap({
  'Mod-b': toggleMark(strong),
  'Mod-i': toggleMark(em),
  'Mod-Shift-x': toggleMark(strike),
  'Mod-e': toggleMark(code),
  'Mod-z': undo,
  'Shift-Mod-z': redo,
  'Mod-y': redo,
  Backspace: undoInputRule,
  Enter: splitListItem(list_item),
  // A new line within the same list item.
  'Shift-Enter': splitBlock,
  Tab: sinkListItem(list_item),
  'Shift-Tab': liftListItem(list_item),
})

// Key events that ProseMirror marks as handled but that belong to the composer.
const passing = new WeakSet<Event>()

// Decorations that highlight find matches.
const findKey = new PluginKey<DecorationSet>('find')
const finding = new Plugin<DecorationSet>({
  key: findKey,
  state: { init: () => DecorationSet.empty, apply: (tr, set) => tr.getMeta(findKey) ?? set.map(tr.mapping, tr.doc) },
  props: { decorations: (state) => findKey.getState(state) },
})

/** Normalizes the link field's input: keeps an explicit scheme, makes a bare email address mailto:, else assumes https://. */
export function hrefOf(typed: string) {
  const href = typed.trim()
  if (!href || /^[a-z][\w+.-]*:/i.test(href)) return href
  return href.includes('@') && !href.includes('/') ? `mailto:${href}` : `https://${href}`
}

const ADDRESS = /^(?:https?:\/\/|mailto:|www\.)\S+$/i

type Linking = { from: number; to: number; href: string; left: number; top: number }

export function Editor(props: Props) {
  const latest = useRef(props)
  latest.current = props
  const mount = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  // The Markdown most recently passed in or emitted; a `value` prop equal to it needs no update.
  const last = useRef(props.value)
  const [, redraw] = useState(0)
  const [linking, setLinking] = useState<Linking | null>(null)

  useLayoutEffect(() => {
    // A selection made while the editor was unfocused (`waiting`), moved to `restoring` on focus until it is re-applied.
    let waiting: Selection | null = null
    let restoring: Selection | null = null
    const view: EditorView = new EditorView(mount.current!, {
      state: EditorState.create({ doc: parseMarkdown(props.value), plugins: [rules, keys, keymap(baseKeymap), history(), finding] }),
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
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) passing.add(e)
        const command = e.metaKey || e.ctrlKey
        if (!command || e.altKey) return false
        const run = (c: Command) => (c(view.state, view.dispatch, view), true)
        if (e.shiftKey && e.code === 'Digit7') return run(toggleList(ordered_list))
        if (e.shiftKey && e.code === 'Digit8') return run(toggleList(bullet_list))
        if (e.shiftKey && e.code === 'Digit9') return run(toggleQuote)
        if (!e.shiftKey && e.key.toLowerCase() === 'k') return openLink(), true
        return false
      },
      handlePaste: paste,
      // Pasted plain text is parsed as Markdown if it looks like it, else kept as lines; ⇧⌘V always pastes plain.
      clipboardTextParser(text, _, plain) {
        if (!plain && looksLikeMarkdown(text)) return sliceOfMarkdown(text)
        const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')
        return new Slice(Fragment.from(lines.map((line) => paragraph.create(null, line ? schema.text(line) : null))), 1, 1)
      },
      // Copied text is the Markdown the message is sent with.
      clipboardTextSerializer(slice) {
        try {
          return serialize(schema.node('doc', null, slice.content.firstChild?.isInline ? paragraph.create(null, slice.content) : slice.content)).markdown
        } catch {
          return slice.content.textBetween(0, slice.content.size, '\n')
        }
      },
      transformPasted: normalized,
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
          waiting = null
          latest.current.onFocus?.(area)
          return false
        },
        blur: () => (latest.current.onBlur?.(), false),
        mousedown: (_, e) => {
          // A click places the caret, so drop any waiting selection.
          waiting = null
          latest.current.onMouseDown?.(e, area)
          return e.defaultPrevented
        },
        drop(view, e) {
          const files = [...(e.dataTransfer?.files ?? [])]
          if (!files.length || !latest.current.onFiles) return false
          // Handle the drop here only; the surrounding composer would attach the files too.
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
    /**
     * Dispatches a programmatic selection change and makes it visible. ProseMirror only paints its selection after it
     * has seen focus arrive, so in an unfocused window the selection is kept in `waiting` and re-applied on focus.
     */
    const shown = (tr: Transaction) => {
      view.dispatch(tr)
      if (document.activeElement === area) view.focus()
      if (!area.classList.contains('ProseMirror-focused')) waiting = view.state.selection
    }
    // Keys the editor handled (such as ⌘K for a link) stop here and don't reach the command palette or the composer.
    area.addEventListener('keydown', (e) => e.defaultPrevented && !passing.has(e) && e.stopPropagation())

    /** Replaces the document with `markdown` by changing only the differing range, then applies `select`. */
    function replace(markdown: string, given: boolean, select?: [number, number]) {
      const next = parseMarkdown(markdown)
      const { doc } = view.state
      let tr = view.state.tr
      const start = doc.content.findDiffStart(next.content)
      if (start != null) {
        let { a: endA, b: endB } = doc.content.findDiffEnd(next.content)!
        const overlap = start - Math.min(endA, endB)
        if (overlap > 0) ((endA += overlap), (endB += overlap))
        tr = tr.replace(start, endA, next.slice(start, endB))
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

    // A non-empty selection starts at its first character (after opening marks); a caret stays where typing continues.
    const selected = (anchors: Written['anchors'], which: 'from' | 'to') => {
      const { selection } = view.state
      return toOffset(anchors, selection[which], which === 'from' && !selection.empty)
    }
    // A value assigned directly (as tests and demos do with a textarea) is applied on the next input or change event.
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
        value({ from, to, insert, select }: Edit) {
          const markdown = area.value
          replace(markdown.slice(0, from) + insert + markdown.slice(to), false, select)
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
          // Apply from the end so earlier positions stay valid.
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

  // Applies a value changed from outside (Write with AI, snippets).
  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view || props.value === last.current) return
    ;(view.dom as unknown as { replace: (markdown: string, given: boolean) => void }).replace(props.value, true)
  }, [props.value])

  useEffect(() => {
    viewRef.current?.setProps({ attributes, editable: () => !latest.current.readOnly })
  }, [props.readOnly, props.placeholder, props.spellCheck, props.label])

  // Marks the find matches and scrolls the current one into view.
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

  /** Paste handler: files when nothing else was copied, a lone URL as a link, Markdown formatted; anything else is left to ProseMirror. */
  function paste(view: EditorView, e: ClipboardEvent) {
    const data = e.clipboardData
    if (!data) return false
    const html = data.getData?.('text/html') ?? ''
    const plain = data.getData?.('text/plain') ?? ''
    const files = [...(data.files ?? [])]
    const copiedText = (html ? new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '' : '') + plain
    if (files.length && !copiedText.trim() && latest.current.onFiles) return latest.current.onFiles(files, view.dom as RichText), true
    const url = plain.trim()
    if (/^https?:\/\/\S+$/i.test(url) && (!html || new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim() === url)) return pasteLink(view, url), true
    if (plain && looksLikeMarkdown(plain) && (!html || onlyShowsText(html))) {
      view.dispatch(view.state.tr.replaceSelection(sliceOfMarkdown(plain)).scrollIntoView())
      return true
    }
    return false
  }

  /** A URL pasted over a selection links it; pasted alone it becomes a link, whose text is replaced by the document title when `nameOf` resolves one (⌘Z undoes that). */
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
      // Separate undo step, so ⌘Z reverts only the rename.
      if (at >= 0) view.dispatch(closeHistory(view.state.tr.replaceWith(at, at + url.length, schema.text(name, marks))))
    })
  }

  /** ⌘K: links the selection if it is itself an address; otherwise opens the link field for the link at the caret or a new one. */
  function openLink() {
    const view = viewRef.current
    if (!view) return
    const { state } = view
    const { from, to, empty, $from } = state.selection
    const existing = link.isInSet($from.marks()) ?? link.isInSet($from.nodeAfter?.marks ?? [])
    const selected = state.doc.textBetween(from, to, ' ').trim()
    if (!empty && !existing && ADDRESS.test(selected)) return view.dispatch(state.tr.addMark(from, to, link.create({ href: hrefOf(selected) })))
    let range = { from, to }
    if (existing && empty) {
      // Extend the range to the whole link around the caret.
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
      // Without layout (as in tests) the field stays at the top.
    }
    setLinking({ ...range, href: existing?.attrs.href ?? '', left, top })
  }

  function setLink(href: string) {
    const view = viewRef.current
    if (!view || !linking) return
    const { from, to } = linking
    const address = hrefOf(href)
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
  const inList = (type: NodeType) => Boolean(state && around(state, bullet_list, ordered_list) >= 0 && state.selection.$from.node(around(state, bullet_list, ordered_list)).type === type)

  return (
    <div className="rich" ref={frame}>
      {props.tools !== false && (
      <div className="rich-tools" role="toolbar" aria-label={t('Formatting')}>
        <Tool icon={<Bold size={15} />} label={t('Bold')} keys="⌘B" active={state && markActive(state, strong)} onClick={run(toggleMark(strong))} />
        <Tool icon={<Italic size={15} />} label={t('Italic')} keys="⌘I" active={state && markActive(state, em)} onClick={run(toggleMark(em))} />
        <Tool icon={<Strikethrough size={15} />} label={t('Strikethrough')} keys="⇧⌘X" active={state && markActive(state, strike)} onClick={run(toggleMark(strike))} />
        <Tool icon={<Code size={15} />} label={t('Code')} keys="⌘E" active={state && markActive(state, code)} onClick={run(toggleMark(code))} />
        <Tool icon={<Link size={15} />} label={t('Link')} keys="⌘K" active={state && markActive(state, link)} onClick={() => !props.readOnly && openLink()} />
        <span className="rich-gap" />
        <Tool icon={<Heading size={15} />} label={t('Heading')} active={state?.selection.$from.parent.type === heading} onClick={run(toggleHeading)} />
        <Tool icon={<TextQuote size={15} />} label={t('Quote')} keys="⇧⌘9" active={state && around(state, blockquote) >= 0} onClick={run(toggleQuote)} />
        <Tool icon={<List size={15} />} label={t('Bulleted list')} keys="⇧⌘8" active={inList(bullet_list)} onClick={run(toggleList(bullet_list))} />
        <Tool icon={<ListOrdered size={15} />} label={t('Numbered list')} keys="⇧⌘7" active={inList(ordered_list)} onClick={run(toggleList(ordered_list))} />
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

/** An icon-only toolbar button; its tooltip shows the name and shortcut. */
function Tool({ icon, label, keys, active, disabled, onClick }: { icon: ReactNode; label: string; keys?: string; active?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="icon small"
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      title={titled(label, keys && keysShown(keys))}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {icon}
    </button>
  )
}

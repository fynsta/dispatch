import {
  AlignCenter, AlignLeft, AlignRight, Baseline, Bold, Code, Heading, IndentDecrease, IndentIncrease, Italic, Link, List, ListOrdered, Redo2, Strikethrough, Table, TextQuote, Underline, Undo2, type LucideIcon,
} from 'lucide-react'
import { redo, redoDepth, undo, undoDepth } from 'prosemirror-history'
import type { Command } from 'prosemirror-state'
import { isInTable } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import type { MouseEvent } from 'react'
import { EDITING } from '../../../../server/keys.ts'
import { shownTextColor, TEXT_COLORS } from '../../../../server/text/textcolors.ts'
import { Action, type ActionProps } from '../../components/Action'
import { below, useContextMenu } from '../../components/ContextMenu'
import type { Command as MenuItem } from '../../components/Palette'
import { t } from '../../i18n'
import { alignAt, aligning, ALIGNMENTS, colorAt, coloring, FORMATS, indentLess, indentMore, isLinked, type Format } from './formats'
import { insertTable, TABLE_COMMANDS } from './tables'

type Props = { view: EditorView | null; readOnly?: boolean; onLink: () => void }

export function EditorTools({ view, readOnly, onLink }: Props) {
  const menu = useContextMenu({ withKeys: true })
  const state = view?.state
  const inTable = Boolean(state && isInTable(state))
  const color = state && colorAt(state)
  const align = state && alignAt(state)
  const AlignIcon = align === 'center' ? AlignCenter : align === 'right' ? AlignRight : AlignLeft

  const run = (command: Command) => () => {
    if (!view || readOnly) return
    command(view.state, view.dispatch, view)
    view.focus()
  }
  const opening = (items: MenuItem[]) => (e: MouseEvent) => {
    if (readOnly) return
    const { x, y } = below(e.currentTarget)
    menu.openAt(x, y, items)
  }
  const openTableMenu = opening(TABLE_COMMANDS.map(({ label, keys, command }) => ({ id: label, label: t(label), keys, group: '', run: run(command) })))
  const openColors = opening([
    ...TEXT_COLORS.map(({ id, name, shown }) => ({ id, label: t(name), group: '', swatch: shown, checked: color === id, run: run(coloring(id)) })),
    { id: 'none', label: t('No color'), group: '', swatch: null, checked: !color, run: run(coloring(null)) },
  ])
  const openAlignments = opening(ALIGNMENTS.map(({ align: to, label }) => ({ id: label, label: t(label), group: '', checked: align === to, run: run(aligning(to)) })))

  const formatTool = (Icon: LucideIcon, { label, keys, command, isOn }: Format) => <Tool icon={<Icon size={15} />} label={t(label)} keys={keys} active={state && isOn(state)} onClick={run(command)} />
  return (
    <>
      <div className="rich-tools" role="toolbar" aria-label={t('Formatting')}>
        {formatTool(Bold, FORMATS.bold)}
        {formatTool(Italic, FORMATS.italic)}
        {formatTool(Underline, FORMATS.underline)}
        {formatTool(Strikethrough, FORMATS.strike)}
        <Tool icon={<Baseline size={15} color={color ? shownTextColor(color) : 'currentColor'} />} label={t('Text color')} active={Boolean(color)} aria-haspopup="menu" onClick={openColors} />
        {formatTool(Code, FORMATS.code)}
        <Tool icon={<Link size={15} />} label={t('Link')} keys={EDITING.link} active={state && isLinked(state)} onClick={() => !readOnly && onLink()} />
        <span className="rich-gap" />
        {formatTool(Heading, FORMATS.heading)}
        {formatTool(TextQuote, FORMATS.quote)}
        {formatTool(List, FORMATS.bullets)}
        {formatTool(ListOrdered, FORMATS.numbers)}
        <Tool icon={<Table size={15} />} label={t('Table', undefined, 'writing')} active={inTable} aria-haspopup={inTable ? 'menu' : undefined} onClick={inTable ? openTableMenu : run(insertTable)} />
        <Tool icon={<AlignIcon size={15} />} label={t('Alignment')} active={Boolean(align)} aria-haspopup="menu" onClick={openAlignments} />
        <Tool icon={<IndentDecrease size={15} />} label={t('Less indented')} keys="⇧Tab" disabled={!state || !indentLess(state)} onClick={run(indentLess)} />
        <Tool icon={<IndentIncrease size={15} />} label={t('More indented')} keys="Tab" disabled={!state || !indentMore(state)} onClick={run(indentMore)} />
        <span className="rich-gap" />
        <Tool icon={<Undo2 size={15} />} label={t('Undo')} keys="⌘Z" disabled={!state || !undoDepth(state)} onClick={run(undo)} />
        <Tool icon={<Redo2 size={15} />} label={t('Redo')} keys="⇧⌘Z" disabled={!state || !redoDepth(state)} onClick={run(redo)} />
      </div>
      {menu.menu}
    </>
  )
}

const Tool = ({ active, ...action }: ActionProps & { active?: boolean }) => <Action className="small" aria-pressed={active} onMouseDown={(e) => e.preventDefault()} {...action} />

import {
  AlignCenter, AlignLeft, AlignRight, Baseline, Bold, Code, Heading, IndentDecrease, IndentIncrease, Italic, Link, List, ListOrdered, Redo2, Strikethrough, Table, TextQuote, Underline, Undo2, type LucideIcon,
} from 'lucide-react'
import { redo, undo } from 'prosemirror-history'
import type { Command, EditorState } from 'prosemirror-state'
import { EDITING } from '../../../../server/keys.ts'
import { shownTextColor } from '../../../../server/text/textcolors.ts'
import { Action, type ActionProps } from '../../components/Action'
import { below, type MenuPlace } from '../../components/ContextMenu'
import { t } from '../../i18n'
import { alignAt, colorAt, FORMATS, indentLess, indentMore, isLinked, type Format, type Tool } from './formats'

const ALIGN_ICONS = { left: AlignLeft, center: AlignCenter, right: AlignRight }

type Props = { state: EditorState; onUse: (tool: Tool, place?: MenuPlace) => void; onLink: () => void }

export function EditorTools({ state, onUse, onLink }: Props) {
  const color = colorAt(state)

  const formatButton = (Icon: LucideIcon, { label, keys, tool, isOn }: Format, iconColor?: string) => (
    <ToolButton
      icon={<Icon size={15} color={iconColor} />}
      label={t(label)}
      keys={keys}
      aria-pressed={isOn(state)}
      aria-haspopup={Array.isArray(tool(state)) ? 'menu' : undefined}
      onClick={(e) => onUse(tool(state), below(e.currentTarget))}
    />
  )
  const commandButton = (Icon: LucideIcon, label: string, keys: string, command: Command) => (
    <ToolButton icon={<Icon size={15} />} label={label} keys={keys} disabled={!command(state)} onClick={() => onUse(command)} />
  )
  return (
    <div className="rich-tools" role="toolbar" aria-label={t('Formatting')}>
      {formatButton(Bold, FORMATS.bold)}
      {formatButton(Italic, FORMATS.italic)}
      {formatButton(Underline, FORMATS.underline)}
      {formatButton(Strikethrough, FORMATS.strike)}
      {formatButton(Baseline, FORMATS.color, color ? shownTextColor(color) : undefined)}
      {formatButton(Code, FORMATS.code)}
      <ToolButton icon={<Link size={15} />} label={t('Link')} keys={EDITING.link} aria-pressed={isLinked(state)} onClick={onLink} />
      <span className="rich-gap" />
      {formatButton(Heading, FORMATS.heading)}
      {formatButton(TextQuote, FORMATS.quote)}
      {formatButton(List, FORMATS.bullets)}
      {formatButton(ListOrdered, FORMATS.numbers)}
      {formatButton(Table, FORMATS.table)}
      {formatButton(ALIGN_ICONS[alignAt(state) ?? 'left'], FORMATS.align)}
      {commandButton(IndentDecrease, t('Less indented'), '⇧Tab', indentLess)}
      {commandButton(IndentIncrease, t('More indented'), 'Tab', indentMore)}
      <span className="rich-gap" />
      {commandButton(Undo2, t('Undo'), '⌘Z', undo)}
      {commandButton(Redo2, t('Redo'), '⇧⌘Z', redo)}
    </div>
  )
}

const ToolButton = (action: ActionProps) => <Action className="small" onMouseDown={(e) => e.preventDefault()} {...action} />

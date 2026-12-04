import { X } from 'lucide-react'
import { classes } from '../classes'

export const RemoveMark = ({ label, onRemove, className }: { label: string; onRemove: () => void; className?: string }) => (
  // Not a <button>: it sits inside a button, an option or a field's <label>, which would press it on any click
  <span
    role="button"
    className={classes('remove-mark', className)}
    aria-label={label}
    title={label}
    onMouseDown={(e) => e.preventDefault()}
    onClick={(e) => (e.preventDefault(), e.stopPropagation(), onRemove())}
  >
    <X size={12} />
  </span>
)

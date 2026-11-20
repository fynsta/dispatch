import { browse } from '../browser'
import { Editor } from './Editor'
import { t } from '../i18n'

/** A task's or an event's notes, in the composer's formatting without its toolbar: as tall as they are, with links that open on click. */
export function NotesEditor({ value, onChange, onBlur, readOnly }: { value: string; onChange?: (notes: string) => void; onBlur?: () => void; readOnly?: boolean }) {
  return (
    <div className="notes">
      <Editor
        value={value}
        onChange={onChange ?? (() => {})}
        tools={false}
        readOnly={readOnly}
        // An invitation's notes are someone else's: loading a picture of theirs would tell them they were read.
        imageSrc={() => ''}
        label={t('Notes')}
        placeholder={readOnly ? undefined : t('Add notes')}
        onBlur={onBlur}
        onKeyDown={(e, area) => e.key === 'Escape' && onBlur && (e.preventDefault(), area.blur())}
        onMouseDown={(e) => {
          const link = (e.target as HTMLElement).closest('a[href]')
          if (!link) return
          e.preventDefault()
          browse(link.getAttribute('href')!)
        }}
      />
    </div>
  )
}

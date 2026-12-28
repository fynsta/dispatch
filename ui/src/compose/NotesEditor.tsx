import { browse } from '../browser'
import { Editor } from './editor/Editor'
import { t } from '../i18n'

export function NotesEditor({ value, onChange, onBlur, readOnly }: { value: string; onChange?: (notes: string) => void; onBlur?: () => void; readOnly?: boolean }) {
  return (
    <div className="notes">
      <Editor
        value={value}
        onChange={onChange ?? (() => {})}
        tools={false}
        readOnly={readOnly}
        // An invitation's notes are someone else's: loading their picture would tell them they were read.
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

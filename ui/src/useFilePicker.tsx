import { useRef } from 'react'

export function useFilePicker(onPick: (files: File[]) => void, { accept, multiple = false, label }: { accept?: string; multiple?: boolean; label?: string } = {}) {
  const field = useRef<HTMLInputElement>(null)
  const input = (
    <input
      ref={field}
      type="file"
      hidden
      accept={accept}
      multiple={multiple}
      aria-label={label}
      onChange={(e) => {
        const files = [...(e.target.files ?? [])]
        e.target.value = ''
        if (files.length) onPick(files)
      }}
    />
  )
  return { open: () => field.current?.click(), input }
}

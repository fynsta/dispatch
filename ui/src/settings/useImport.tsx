import { Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { useWork } from '../useWork'

/**
 * Imports a file the user picks with `button`: `send` takes its text, and what it answers is `imported`; `after` runs
 * once an import succeeds.
 */
export function useImport<R>(send: (text: string) => Promise<R>, after?: () => unknown) {
  const { busy, error, run } = useWork(after)
  const [imported, setImported] = useState<R | null>(null)
  const file = useRef<HTMLInputElement>(null)
  /** The button that picks the file, `label`led, for a file called `kind` of the types `accept` lists. */
  const button = (label: string, kind: string, accept: string) => (
    <>
      <button className="ghost" disabled={busy} onClick={() => file.current?.click()}>
        <Upload size={15} /> {label}
      </button>
      <input
        ref={file}
        type="file"
        accept={accept}
        hidden
        aria-label={kind}
        onChange={(e) => {
          const chosen = e.target.files?.[0]
          e.target.value = ''
          if (!chosen) return
          setImported(null)
          run(async () => setImported(await send(await chosen.text())))
        }}
      />
    </>
  )
  return { busy, error, imported, button }
}

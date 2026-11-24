import { Upload } from 'lucide-react'
import { useState } from 'react'
import { useWork } from '../useWork'
import { useFilePicker } from '../useFilePicker'

/**
 * Imports a file the user picks with `button`, `label`led, for a file called `kind` of the types `accept` lists: `send`
 * takes its text, and what it answers is `imported`; `after` runs once an import succeeds.
 */
export function useImport<R>({ label, kind, accept }: { label: string; kind: string; accept: string }, send: (text: string) => Promise<R>, after?: () => unknown) {
  const { busy, error, run } = useWork(after)
  const [imported, setImported] = useState<R | null>(null)
  const picker = useFilePicker(([chosen]) => (setImported(null), run(async () => setImported(await send(await chosen.text())))), { accept, label: kind })
  const button = (
    <>
      <button className="ghost" disabled={busy} onClick={picker.open}>
        <Upload size={15} /> {label}
      </button>
      {picker.input}
    </>
  )
  return { busy, error, imported, button }
}

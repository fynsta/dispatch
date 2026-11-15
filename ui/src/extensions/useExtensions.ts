import { useEffect, useRef, useState } from 'react'
import { call, urlOf } from '../api'
import { extensionApi, failed } from './extensionApi'
import type { Command } from '../components/Palette'
import type { Shared } from '../app/shared'
import type { Asked } from './ExtensionDialogs'
import type { Command as Added } from '../../../extensions/dispatch'
import type { Extension } from '../../../server/api/extensions.js'
import { extensionShortcut, type Keymap } from '../../../server/keys.ts'

type Loaded = { commands: Added[]; unloaders: (() => void)[] }
const unload = ({ unloaders }: Loaded) => unloaders.forEach((fn) => fn())

/**
 * The extensions: which there are, loading the main.js of those turned on and unloading those turned off, their
 * commands for the palette, and what one has asked the window to show.
 */
export function useExtensions({ settings, saveSettings, notify, remember, keymap }: Pick<Shared, 'settings' | 'saveSettings' | 'notify' | 'remember'> & { keymap: Keymap }) {
  const [extensions, setExtensions] = useState<Extension[]>([])
  const [asked, setAsked] = useState<Asked | null>(null)
  const [loaded, setLoaded] = useState<Map<string, Loaded>>(new Map())
  const live = useRef(loaded)
  live.current = loaded
  const started = useRef(new Set<string>())
  const aiReady = useRef(false)
  aiReady.current = settings.ai?.ready === true
  const on = settings.extensions ?? []

  useEffect(() => void call('GET /api/extensions').then(setExtensions, () => {}), [on.join()])

  useEffect(() => {
    for (const [id, extension] of live.current) if (!on.includes(id)) (unload(extension), drop(id))
    for (const extension of extensions) if (on.includes(extension.id) && !started.current.has(extension.id)) void load(extension)
  }, [extensions])

  useEffect(() => () => live.current.forEach(unload), [])

  const drop = (id: string) => (started.current.delete(id), setLoaded((l) => new Map([...l].filter(([key]) => key !== id))))

  async function load(extension: Extension) {
    const commands: Added[] = []
    const host = {
      addCommand: (command: Added) => void commands.push(command),
      ask: setAsked,
      notify,
      remember,
      aiReady: () => aiReady.current,
    }
    const { dispatch, unloaders } = extensionApi(extension.id, host)
    started.current.add(extension.id)
    try {
      const module = await import(/* @vite-ignore */ urlOf('GET /api/extensions/:id/main.js', { id: extension.id }))
      await module.default(dispatch)
      setLoaded((l) => new Map(l).set(extension.id, { commands: [...commands], unloaders }))
    } catch (error) {
      drop(extension.id)
      notify(failed(extension.name, error))
    }
  }

  const turn = (id: string, value: boolean) => saveSettings({ extensions: value ? [...on, id] : on.filter((x) => x !== id) })

  const commands: Command[] = extensions.flatMap((extension) =>
    (loaded.get(extension.id)?.commands ?? []).map((c) => {
      const id = extensionShortcut(extension.id, c.id)
      return {
        id,
        label: c.label,
        group: extension.name,
        keys: keymap[id]?.[0],
        run: () => void Promise.resolve(c.run()).catch((error) => (setAsked(null), notify(failed(extension.name, error)))),
      }
    }),
  )
  /** Runs the command a key was given to; false when its extension isn't on. */
  function run(id: string) {
    const command = commands.find((c) => c.id === id)
    command?.run()
    return Boolean(command)
  }

  return { extensions, turn, commands, run, asked, closeAsked: () => setAsked(null) }
}

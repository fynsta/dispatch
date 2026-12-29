import { useEffect, useRef, useState } from 'react'
import { call, urlOf } from '../api'
import { extensionApi, failed, type Host } from './extensionApi'
import type { Command } from '../components/Palette'
import type { Asked } from './ExtensionDialogs'
import type { Command as Added } from '../../../extensions/dispatch'
import type { Extension } from '../../../server/api/extensions.ts'
import type { SettingsChange, ShownSettings } from '../../../server/api/settings.ts'
import { extensionShortcut, type Keymap } from '../../../server/keys.ts'

export function useExtensions({
  settings,
  saveSettings,
  notify,
  remember,
  keymap,
}: Pick<Host, 'notify' | 'remember'> & { settings: ShownSettings; saveSettings: (changes: SettingsChange) => Promise<unknown>; keymap: Keymap }) {
  const [extensions, setExtensions] = useState<Extension[]>([])
  const [asked, setAsked] = useState<Asked | null>(null)
  const [loaded, setLoaded] = useState<Map<string, Added[]>>(new Map())
  const live = useRef(loaded)
  live.current = loaded
  const started = useRef(new Set<string>())
  const aiReady = useRef(false)
  aiReady.current = settings.ai.ready
  const on = settings.extensions

  useEffect(() => void call('GET /api/extensions').then(setExtensions, () => {}), [on.join()])

  useEffect(() => {
    for (const id of live.current.keys()) if (!on.includes(id)) drop(id)
    for (const extension of extensions) if (on.includes(extension.id) && !started.current.has(extension.id)) void load(extension)
  }, [extensions])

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
    const dispatch = extensionApi(extension.id, host)
    started.current.add(extension.id)
    try {
      const module = await import(/* @vite-ignore */ urlOf('GET /api/extensions/:id/main.js', { id: extension.id }))
      await module.default(dispatch)
      setLoaded((l) => new Map(l).set(extension.id, [...commands]))
    } catch (error) {
      drop(extension.id)
      notify(failed(extension.name, error))
    }
  }

  const turn = (id: string, value: boolean) => saveSettings({ extensions: value ? [...on, id] : on.filter((x) => x !== id) })

  const commands: Command[] = extensions.flatMap((extension) =>
    (loaded.get(extension.id) ?? []).map((c) => {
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
  function run(id: string) {
    const command = commands.find((c) => c.id === id)
    command?.run()
    return Boolean(command)
  }

  return { extensions, turn, commands, run, asked, closeAsked: () => setAsked(null) }
}

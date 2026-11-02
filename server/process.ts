// Runs the server in its own process beside the app's main process, so heavy work (sync, large searches) never blocks
// the windows and menus (desktop/server.ts starts it). It receives startServer's options as carried by remote.ts and
// replies with the server's callable surface for the app.
import { described, line, rebuilt } from './remote.ts'
import { sealer } from './sealing.ts'

const port = (process as any).parentPort
let end: ReturnType<typeof line> | null = null

port.on('message', async ({ data }: { data: any }) => {
  if (end) return end.heard(data)
  const { options, key, resourcesPath } = data
  if (resourcesPath && !process.resourcesPath) Object.assign(process, { resourcesPath })
  const mine: Map<string, Function> = new Map()
  end = line((message) => port.postMessage(message), mine)
  const given = rebuilt(options, end.call)
  given.platform.secrets = sealer(Buffer.from(key, 'base64'))
  try {
    const { startServer } = await import('./index.ts')
    const server = await startServer(given)
    const close = server.close
    server.close = async () => {
      await close()
      setImmediate(() => process.exit(0))
    }
    const { shape, functions } = described(server)
    for (const [path, fn] of functions) mine.set(path, fn)
    port.postMessage({ started: shape })
  } catch (error) {
    const failed = (error as Error | undefined)
    port.postMessage({ failed: { message: failed?.message ?? String(error), stack: failed?.stack } })
  }
})

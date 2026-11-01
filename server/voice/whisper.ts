import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { cpus } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as log from '../log.ts'
import { dataDir } from '../platform.ts'
import { t } from '../words.ts'

/*
 * Whisper on this computer, through whisper.cpp's server: the engine on Windows and Linux, and on the Mac for German and
 * English in one sentence. Its program comes with Dispatch (package.json's extraResources, scripts/package.sh); its models
 * are downloaded when first wanted, from whisper.cpp's own listing on Hugging Face, checked against the SHA-256 below, into
 * the app data's models/. The server runs while dictation is used, and stops after five minutes without it.
 */

export const MODELS = {
  turbo: { file: 'ggml-large-v3-turbo-q5_0.bin', size: 574041195, sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2' },
  small: { file: 'ggml-small-q5_1.bin', size: 190085487, sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb' },
}
const SOURCE = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main'
const IDLE = 5 * 60_000

const folder = () => join(dataDir(), 'models')
const exe = process.platform === 'win32' ? 'whisper-server.exe' : 'whisper-server'

/**
 * Where whisper.cpp's server is: DISPATCH_WHISPER names it, or the address of one already running, as tests and demos
 * have ('none' for none); else the one packaged with Dispatch, or in vendor/whisper/ of the repository. Null without one.
 */
export function program() {
  const given = process.env.DISPATCH_WHISPER
  if (given) return given === 'none' ? null : given
  const packaged = process.resourcesPath && join(process.resourcesPath, 'whisper', exe)
  const repository = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'vendor', 'whisper', exe)
  return [packaged, repository].find((path) => path && existsSync(path)) ?? null
}

export type Model = keyof typeof MODELS

const running = (given: string | null) => /^https?:\/\//.test(given ?? '')

/**
 * A model by its name, which a request gives: none for a name that isn't one of MODELS' own, such as "constructor".
 */
const modelOf = (name: string) => (Object.hasOwn(MODELS, name) ? MODELS[(name as Model)] : undefined)

/**
 * Where a model is kept.
 */
export const pathOf = (name: string) => join(folder(), MODELS[(name as Model)].file)

/**
 * Whether a model is here, whole.
 */
export function has(name: string) {
  if (running(program())) return true
  const model = modelOf(name)
  const path = model && pathOf(name)
  return Boolean(path && existsSync(path) && statSync(path).size === model.size)
}

/** Each model, with whether it is here, by the names MODELS has, which Object.fromEntries can't tell. */
export const models = () =>
  (Object.fromEntries(Object.entries(MODELS).map(([name, m]) => [name, { size: m.size, here: has(name) }])) as import('../api/voice.js').VoiceState['models'])

/**
 * Removes a model, as Settings does.
 */
export function remove(name: string) {
  if (!modelOf(name)) return
  stop()
  rmSync(pathOf(name), { force: true })
}

/**
 * Downloads a model, telling `onProgress(done, total)` as it comes, into a file that becomes the model only once its
 * SHA-256 is the one expected. `source` stands in for Hugging Face in tests.
 */
export async function download(name: string, onProgress?: (done: number, total: number) => void, signal?: AbortSignal, source = process.env.DISPATCH_MODELS ?? SOURCE) {
  const model = modelOf(name)
  if (!model) throw new Error(t('Dispatch doesn’t know that model.'))
  if (has(name)) return
  mkdirSync(folder(), { recursive: true })
  const partial = `${pathOf(name)}.part`
  let response
  try {
    response = await fetch(`${source}/${model.file}`, { signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error(t('The speech model can’t be downloaded. Is this computer online?'))
  }
  if (!response.ok || !response.body) throw new Error(t('The speech model can’t be downloaded: {name} answered {status}.', { name: 'Hugging Face', status: response.status }))
  const hash = createHash('sha256')
  const out = createWriteStream(partial)
  let done = 0
  try {
    for await (const chunk of response.body) {
      hash.update(chunk)
      done += chunk.length
      if (!out.write(chunk)) await new Promise((resolve) => out.once('drain', resolve))
      onProgress?.(done, model.size)
    }
    await (new Promise((resolve, reject) => out.end((error: Error | null | undefined) => (error ? reject(error) : resolve()))) as Promise<void>)
  } catch (error) {
    out.destroy()
    rmSync(partial, { force: true })
    throw error
  }
  if (hash.digest('hex') !== model.sha256) {
    rmSync(partial, { force: true })
    throw new Error(t('The speech model came changed on the way, and was not kept. Try again.'))
  }
  renameSync(partial, pathOf(name))
  log.info('whisper: model downloaded', { model: name, bytes: done })
}

let server: { model: string; child: import('node:child_process').ChildProcess; ready: Promise<string> } | null = null
let idle: NodeJS.Timeout | undefined

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = (probe.address() as import('node:net').AddressInfo)
      probe.close(() => resolve(port))
    })
    probe.on('error', reject)
  })

/**
 * The address of whisper.cpp's server with `name`'s model, started if it isn't, and kept while it is used.
 */
export async function serve(name: string): Promise<string> {
  const given = program()
  if (!given) throw new Error(t('Whisper doesn’t come with this copy of Dispatch.'))
  clearTimeout(idle)
  idle = setTimeout(stop, IDLE)
  idle.unref?.()
  if (running(given)) return given.replace(/\/+$/, '')
  if (server?.model === name) return server.ready
  stop()
  if (!has(name)) throw new Error(t('The speech model isn’t downloaded yet.'))
  const port = await freePort()
  const threads = String(Math.max(1, Math.min(8, cpus().length - 1)))
  const child = spawn(given, ['-m', pathOf(name), '--host', '127.0.0.1', '--port', String(port), '-t', threads], { stdio: ['ignore', 'ignore', 'pipe'] })
  let said = ''
  child.stderr.on('data', (chunk) => (said = (said + chunk).slice(-2000)))
  const url = `http://127.0.0.1:${port}`
  const ready: Promise<string> = new Promise((resolve, reject) => {
    child.once('exit', (code) => {
      if (server?.child === child) server = null
      reject(new Error(t('Whisper stopped ({code}).', { code })))
      if (code) log.warn('whisper: server stopped', { code, said })
    })
    child.once('error', (error) => reject(new Error(t('Whisper couldn’t start: {error}', { error: error.message }))))
    // Loading a model takes a few seconds; it answers once it has.
    const started = Date.now()
    const poll = async () => {
      if (server?.child !== child) return
      try {
        if ((await fetch(url)).ok) return resolve(url)
      } catch {
        // Not yet.
      }
      if (Date.now() - started > 90_000) return reject(new Error(t('Whisper took too long to start.')))
      setTimeout(poll, 250)
    }
    setTimeout(poll, 250)
  })
  ready.catch(() => {})
  server = { model: name, child, ready }
  return ready
}

/** Stops whisper.cpp's server, if it runs. */
export function stop() {
  clearTimeout(idle)
  server?.child.kill()
  server = null
}

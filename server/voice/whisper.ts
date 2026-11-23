import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { cpus } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as log from '../log.ts'
import { clamp } from '../numbers.ts'
import { dataDir } from '../platform.ts'
import * as scheduler from '../scheduler.ts'
import type { Loop } from '../scheduler.ts'
import { t } from '../text/words.ts'
import type { VoiceState } from '../api/voice.js'

/*
 * Whisper on this computer through whisper.cpp's server: the engine on Windows and Linux, and on the Mac for German and
 * English mixed in one sentence. The program ships with Dispatch (package.json's extraResources, scripts/package.sh).
 * Models are downloaded on first use from whisper.cpp's Hugging Face listing, verified against the SHA-256 below, into
 * models/ in the app data. The server runs while dictation is in use and stops after five minutes idle.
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
 * Locates whisper.cpp's server: DISPATCH_WHISPER gives its path, or the URL of one already running (tests and demos),
 * or 'none' for none; otherwise the one packaged with Dispatch, or vendor/whisper/ in the repository. Null if not found.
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

/** The model for a name from a request; undefined for names not in MODELS (such as "constructor"). */
const modelOf = (name: string) => (Object.hasOwn(MODELS, name) ? MODELS[(name as Model)] : undefined)

/** The file path of a model. */
export const pathOf = (name: string) => join(folder(), MODELS[(name as Model)].file)

/** Whether a model is present and complete (its size matches). */
export function has(name: string) {
  if (running(program())) return true
  const model = modelOf(name)
  const path = model && pathOf(name)
  return Boolean(path && existsSync(path) && statSync(path).size === model.size)
}

/** Each model with whether it is present, keyed by MODELS' names (the cast is needed because Object.fromEntries loses the key type). */
export const models = () =>
  (Object.fromEntries(Object.entries(MODELS).map(([name, model]) => [name, { size: model.size, here: has(name) }])) as VoiceState['models'])

/** Deletes a model (and stops the server using it). */
export function remove(name: string) {
  if (!modelOf(name)) return
  stop()
  rmSync(pathOf(name), { force: true })
}

/**
 * Downloads a model, reporting `onProgress(done, total)`, into a temporary file that becomes the model only after its
 * SHA-256 matches. `source` replaces Hugging Face in tests.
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

let server: { model: string; child: ChildProcess; ready: Promise<string> } | null = null
let idle: Loop | undefined

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = (probe.address() as AddressInfo)
      probe.close(() => resolve(port))
    })
    probe.on('error', reject)
  })

/** The address of whisper.cpp's server running `name`'s model; starts it if needed and keeps it alive while in use. */
export async function serve(name: string): Promise<string> {
  const given = program()
  if (!given) throw new Error(t('Whisper doesn’t come with this copy of Dispatch.'))
  idle?.stop()
  idle = scheduler.after(IDLE, stop)
  if (running(given)) return given.replace(/\/+$/, '')
  if (server?.model === name) return server.ready
  stop()
  if (!has(name)) throw new Error(t('The speech model isn’t downloaded yet.'))
  const port = await freePort()
  const threads = String(clamp(cpus().length - 1, 1, 8))
  const child = spawn(given, ['-m', pathOf(name), '--host', '127.0.0.1', '--port', String(port), '-t', threads], { stdio: ['ignore', 'ignore', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (chunk) => (stderr = (stderr + chunk).slice(-2000)))
  const url = `http://127.0.0.1:${port}`
  const ready: Promise<string> = new Promise((resolve, reject) => {
    child.once('exit', (code) => {
      if (server?.child === child) server = null
      reject(new Error(t('Whisper stopped ({code}).', { code })))
      if (code) log.warn('whisper: server stopped', { code, said: stderr })
    })
    child.once('error', (error) => reject(new Error(t('Whisper couldn’t start: {error}', { error: error.message }))))
    // Loading a model takes a few seconds; the server answers once it has loaded.
    const started = Date.now()
    const poll = async () => {
      if (server?.child !== child) return
      try {
        if ((await fetch(url)).ok) return resolve(url)
      } catch {
        // Not ready yet; poll again.
      }
      if (Date.now() - started > 90_000) return reject(new Error(t('Whisper took too long to start.')))
      scheduler.after(250, poll)
    }
    scheduler.after(250, poll)
  })
  ready.catch(() => {})
  server = { model: name, child, ready }
  return ready
}

/** Stops whisper.cpp's server, if it runs. */
export function stop() {
  idle?.stop()
  server?.child.kill()
  server = null
}

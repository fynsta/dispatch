import { extname } from 'node:path'
import { Worker } from 'node:worker_threads'
import { fileTextLength, nextUnread, putFileTexts, type Unread } from './cacheFileTexts.ts'
import { sourcePath } from './cacheSources.ts'
import type { Answer, Asked, FileText } from './fileTextWorker.ts'
import { keptSince } from './mailKeptSince.ts'
import { after, every, oneAtATime } from '../scheduler.ts'
import { SECOND_MS } from '../text/dates.ts'
import { MB } from '../text/sizes.ts'

export const limits = { time: 20 * SECOND_MS, memory: 1000 * MB }
const MEMORY_CHECKED_EVERY = 100
const FILES_MOST = 20
const TEXTS_TOTAL = 1_000_000_000
const HEAP_MB = 512

const WORKER = new URL(`./fileTextWorker${extname(import.meta.url)}`, import.meta.url)

let worker: Worker | null = null
let heard: (answer: Answer | null) => void = () => {}

function startWorker() {
  const started = new Worker(WORKER, { resourceLimits: { maxOldGenerationSizeMb: HEAP_MB }, stdout: true, stderr: true })
  const pass = (answer: Answer | null) => started === worker && heard(answer)
  started.on('message', pass)
  started.on('error', () => pass(null))
  started.unref()
  return started
}

function stopWorker() {
  const stopping = worker?.terminate()
  worker = null
  return stopping
}

async function memoryOf(reading: Worker) {
  const { used_heap_size: heap, external_memory: buffers } = await reading.getHeapStatistics()
  return heap + buffers
}

function limited(reading: Worker, stop: () => void) {
  const time = after(limits.time, stop)
  // A worker's resourceLimits leave out array buffers, which hold what a PDF unpacks to.
  const memory = every(MEMORY_CHECKED_EVERY, async () => {
    const taken = await memoryOf(reading).catch(() => 0)
    if (memory.running && taken > limits.memory) stop()
  })
  return { stop: () => (time.stop(), memory.stop()) }
}

const read = (asked: Asked) =>
  new Promise<{ files: FileText[]; whole: boolean }>((resolve) => {
    const files: FileText[] = []
    const end = async (whole: boolean) => {
      limit.stop()
      if (!whole) await stopWorker()
      resolve({ files, whole })
    }
    const reading = (worker ??= startWorker())
    let limit = limited(reading, () => end(false))
    heard = (answer) => {
      if (!answer || 'done' in answer) return end(Boolean(answer))
      files.push(answer.file)
      limit.stop()
      limit = limited(reading, () => end(false))
    }
    reading.postMessage(asked)
  })

async function textsIn({ source, files }: Unread) {
  const texts: FileText[] = []
  const to = Math.min(files, FILES_MOST)
  for (let from = 0; from < to; ) {
    const got = await read({ path: sourcePath(source), from, to })
    texts.push(...got.files.filter((file) => file.text))
    if (got.whole) break
    from += got.files.length + 1
  }
  return texts
}

const next = () => (fileTextLength() < TEXTS_TOTAL ? nextUnread(keptSince()) : undefined)

export const readFileTexts = oneAtATime(async () => {
  try {
    for (let unread = next(); unread; unread = next()) putFileTexts(unread.source, await textsIn(unread))
  } finally {
    await stopWorker()
  }
})

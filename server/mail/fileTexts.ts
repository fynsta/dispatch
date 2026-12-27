import { extname } from 'node:path'
import { Worker } from 'node:worker_threads'
import { fileTextBytes, nextUnread, putFileTexts, type Unread } from './cacheFileTexts.ts'
import { sourcePath } from './cacheSources.ts'
import type { Answer, Asked, FileText } from './fileTextWorker.ts'
import { keptSince } from './mailKeptSince.ts'
import { after, oneAtATime } from '../scheduler.ts'
import { SECOND_MS } from '../text/dates.ts'
import { MB } from '../text/sizes.ts'

export const timing = { file: 20 * SECOND_MS }
const FILES_MOST = 20
const TEXTS_TOTAL = 300 * MB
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
  void worker?.terminate()
  worker = null
}

const read = (asked: Asked) =>
  new Promise<{ files: FileText[]; whole: boolean }>((resolve) => {
    const files: FileText[] = []
    const end = (whole: boolean) => {
      limit.stop()
      if (!whole) stopWorker()
      resolve({ files, whole })
    }
    const startLimit = () => after(timing.file, () => end(false))
    let limit = startLimit()
    heard = (answer) => {
      if (!answer || 'done' in answer) return end(Boolean(answer))
      files.push(answer.file)
      limit.stop()
      limit = startLimit()
    }
    worker ??= startWorker()
    worker.postMessage(asked)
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

const next = () => (fileTextBytes() < TEXTS_TOTAL ? nextUnread(keptSince()) : undefined)

export const readFileTexts = oneAtATime(async () => {
  try {
    for (let unread = next(); unread; unread = next()) putFileTexts(unread.source, await textsIn(unread))
  } finally {
    stopWorker()
  }
})

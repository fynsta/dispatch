import { readFileSync } from 'node:fs'
import { parentPort } from 'node:worker_threads'
import { gunzipSync } from 'node:zlib'
import { simpleParser } from 'mailparser'
import { textOfFile } from './fileText.ts'
import { isSearchable } from './filekinds.ts'

export type FileText = { name: string; type: string; text: string }

export type Asked = { path: string; from: number; to: number }

export type Answer = { file: FileText } | { done: true }

const PARSING = { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true }

const answer = (message: Answer) => parentPort!.postMessage(message)

parentPort!.on('message', async ({ path, from, to }: Asked) => {
  const { attachments } = await simpleParser(gunzipSync(readFileSync(path)), PARSING)
  const files = attachments.map(({ filename = '', contentType, content }) => ({ filename, contentType, content })).filter(isSearchable)
  for (const { filename, contentType, content } of files.slice(from, to)) {
    answer({ file: { name: filename, type: contentType, text: await textOfFile(content).catch(() => '') } })
  }
  answer({ done: true })
})

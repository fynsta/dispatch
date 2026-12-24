import type { DragEvent } from 'react'
import type { Attachment } from '../../server/api/files.ts'
import { MINUTE_MS } from '../../server/text/dates.ts'

export const carriesFiles = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes('Files'))

export const dataUrlOf = (file: Attachment) => `data:${file.contentType};base64,${file.content}`

const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))

export const blobUrlOf = (file: Attachment) =>
  URL.createObjectURL(new Blob([bytesOf(file.content)], { type: file.contentType }))

export const fileOf = ({ name, content }: { name: string; content: string }) => new File([bytesOf(content)], name)

export function readFile(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      resolve({ filename: file.name, contentType: file.type || 'application/octet-stream', size: file.size, content: String(reader.result).split(',')[1] ?? '' })
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export function download(href: string, name = '') {
  const link = document.createElement('a')
  link.href = href
  link.download = name
  link.click()
}

export function downloadBlob(blob: Blob, name: string) {
  const href = URL.createObjectURL(blob)
  download(href, name)
  setTimeout(() => URL.revokeObjectURL(href), MINUTE_MS)
}

import type { DragEvent } from 'react'
import type { Attachment } from '../../server/api/compose.js'

/** Whether the drag carries files (from Finder, say) rather than text or an in-app item. */
export const carriesFiles = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes('Files'))

/** A file picked or dropped, read as an attachment with its content in base64. */
export function readFile(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      resolve({ filename: file.name, contentType: file.type || 'application/octet-stream', size: file.size, content: String(reader.result).split(',')[1] ?? '' })
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

/** Downloads `href`, named `name`; without one, the browser uses the name the server sends. */
export function download(href: string, name = '') {
  const link = document.createElement('a')
  link.href = href
  link.download = name
  link.click()
}

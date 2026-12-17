import type * as React from 'react'
import { useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import { call, type ServerError } from '../api'
import { useContextMenu } from '../components/ContextMenu'
import { blobUrlOf, carriesFiles, dataUrlOf, readFile } from '../files'
import type { Shown } from '../mail/FileViewer'
import { lookOf } from '../../../server/mail/filekinds.ts'
import { useFilePicker } from '../useFilePicker'
import { locale, t } from '../i18n'
import { useAsked } from '../useCalled'
import { type RichText } from './Editor'
import { filesLimit, filesOf, filesSize, largestOf } from './largest'
import { size } from '../../../server/text/sizes.ts'
import type { Edit } from './rich'
import type { Account } from '../../../server/api/accounts.ts'
import type { Draft } from '../../../server/api/compose.ts'
import type { Attachment } from '../../../server/api/files.ts'
import { providerOf } from '../../../server/mail/providers.ts'
import { linkMarkdown, pictureMarkdown } from '../../../server/mail/markdown.ts'

export type Attaching = { names: string[]; files: Promise<Attachment[] | Error> }

type Scope = {
  attaching?: Attaching
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  latest: React.RefObject<Draft>
  sendingAccount: Account | undefined
  arrived: (d: Draft, withFiles: Draft) => void
  unqueue: () => void
  setError: (error: string) => void
  unask: () => void
  ownEnd: (text: string) => number
  apply: (edit: Edit) => void
}

export function useComposerFiles({ attaching, draft, setDraft, latest, sendingAccount, arrived, unqueue, setError, unask, ownEnd, apply }: Scope) {
  const [arriving, setArriving] = useState(attaching?.names ?? [])
  const [uploading, setUploading] = useState<Attachment[]>([])
  const picker = useFilePicker(attach, { multiple: true })

  useEffect(() => {
    let closed = false
    attaching?.files.then((files) => {
      if (closed) return
      setArriving([])
      if (files instanceof Error) {
        unqueue()
        return setError(t('The attachments could not be added: {error}', { error: files.message }))
      }
      arrived(latest.current, { ...latest.current, attachments: [...files, ...latest.current.attachments] })
      setDraft((d) => ({ ...d, attachments: [...files, ...d.attachments] }))
    })
    return () => {
      closed = true
    }
  }, [])

  const hasFiles = draft.attachments.length > 0
  const [largest, setLargest] = useState<{ accountId: string; largest: number | null }>()
  useAsked(hasFiles ? () => largestOf(draft.accountId) : null, [draft.accountId, hasFiles], (l) => setLargest({ accountId: draft.accountId, largest: l }))
  const serverSaid = largest?.accountId === draft.accountId ? largest.largest : undefined
  const total = filesSize(draft)
  const limit = filesLimit(serverSaid)
  const tooLarge = total > limit

  const cloud = sendingAccount ? providerOf(sendingAccount).cloud : null
  const canShare = Boolean(cloud)
  const [unshared, setUnshared] = useState<{ error: ServerError; files: Attachment[] } | null>(null)
  const [inside, setInside] = useState(false)

  function overLimit() {
    const going: Attachment[] = []
    let left = total
    for (const file of filesOf(draft.attachments).sort((a, b) => b.size - a.size)) {
      if (left <= limit) break
      going.push(file)
      left -= file.size
    }
    return going
  }

  async function shareAsLinks(files = overLimit()) {
    unask()
    setUnshared(null)
    setUploading((u) => [...u, ...files])
    for (const [i, file] of files.entries()) {
      try {
        const { link, scope } = await call('POST /api/cloud/upload', { account: draft.accountId, filename: file.filename, contentType: file.contentType, content: file.content })
        if (scope === 'organization') setInside(true)
        setDraft((d) => {
          const at = ownEnd(d.text)
          const above = d.text.slice(0, at).trimEnd()
          const line = `${linkMarkdown(file.filename, link)} (${size(file.size, { t, locale })})`
          return { ...d, text: `${above}${above ? '\n\n' : ''}${line}${d.text.slice(at) || '\n'}`, attachments: d.attachments.filter((a) => a !== file) }
        })
      } catch (e) {
        setUnshared({ error: e as ServerError, files: files.slice(i) })
        unqueue()
        break
      } finally {
        setUploading((u) => u.filter((f) => f !== file))
      }
    }
  }

  const add = (added: Attachment[]) => setDraft((d) => ({ ...d, attachments: [...d.attachments, ...added] }))
  const removeFile = (at: number) => setDraft((d) => ({ ...d, attachments: d.attachments.filter((_, i) => i !== at) }))

  async function attach(list: FileList | File[] | null) {
    add(await Promise.all([...(list ?? [])].map(readFile)))
  }

  const [viewing, setViewing] = useState<{ files: Shown[]; at: number } | null>(null)
  function look(file: Attachment) {
    const viewable = filesOf(draft.attachments).flatMap((a) => {
      const look = lookOf(a)
      return look ? [{ a, look }] : []
    })
    const at = viewable.findIndex(({ a }) => a === file)
    return at < 0 ? undefined : () => setViewing({ at, files: viewable.map(({ a, look }) => ({ filename: a.filename, url: blobUrlOf(a), look, saves: true })) })
  }
  function stopViewing() {
    viewing?.files.forEach((f) => URL.revokeObjectURL(f.url))
    setViewing(null)
  }

  const { open, menu: fileMenu } = useContextMenu()
  function openFileMenu(e: MouseEvent, at: number) {
    const lookAt = look(draft.attachments[at])
    open(e, [
      ...(lookAt ? [{ id: 'file-look', label: t('Preview'), group: '', keys: 'Space', run: lookAt }] : []),
      { id: 'file-remove', label: t('Remove attachment'), group: '', run: () => removeFile(at) },
      ...(canShare && !uploading.includes(draft.attachments[at])
        ? [{ id: 'file-share', label: t('Share as a link to your {cloud}', { cloud }), group: '', run: () => void shareAsLinks([draft.attachments[at]]) }]
        : []),
    ])
  }

  const pictures = useRef(new Map<string, string>())
  const imageSrc = (src: string) => {
    if (pictures.current.has(src)) return pictures.current.get(src)
    const file = latest.current.attachments.find((a) => a.cid && `cid:${a.cid}` === src)
    return file?.content ? dataUrlOf(file) : undefined
  }

  async function putIn(list: FileList | File[], area: RichText) {
    const all = [...list]
    const images = all.filter((f) => f.type.startsWith('image/'))
    if (all.length > images.length) attach(all.filter((f) => !images.includes(f)))
    if (!images.length) return
    const { selectionStart: from, selectionEnd: to } = area
    const added = await Promise.all(images.map(async (f) => ({ ...(await readFile(f)), cid: `${crypto.randomUUID()}@dispatch` })))
    add(added)
    for (const a of added) pictures.current.set(`cid:${a.cid}`, dataUrlOf(a))
    const insert = added.map((a) => pictureMarkdown(a.filename, `cid:${a.cid}`)).join('\n')
    apply({ from, to, insert, select: [from + insert.length, from + insert.length] })
  }

  const [filesOver, setFilesOver] = useState(false)
  const dropping = {
    onDragOver: (e: DragEvent) => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      e.stopPropagation()
      setFilesOver(true)
    },
    onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setFilesOver(false),
    onDrop: (e: DragEvent) => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      e.stopPropagation()
      setFilesOver(false)
      attach(e.dataTransfer.files)
    },
  }

  return {
    picker, fileMenu, openFileMenu, removeFile, look, viewing, stopViewing, arriving, uploading, waiting: arriving.length > 0 || uploading.length > 0,
    serverSaid, total, limit, tooLarge, canShare, cloud, unshared, inside, overLimit, shareAsLinks,
    attach, imageSrc, putIn, filesOver, setFilesOver, dropping,
  }
}

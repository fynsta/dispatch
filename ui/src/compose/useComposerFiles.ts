import type * as React from 'react'
import { useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import { call, type ServerError } from '../api'
import { useContextMenu } from '../components/ContextMenu'
import { blobUrlOf, carriesFiles, dataUrlOf, readFile } from '../files'
import type { Shown } from '../mail/FileViewer'
import { lookOf } from '../../../server/mail/filekinds.ts'
import { useFilePicker } from '../useFilePicker'
import { listed, locale, t } from '../i18n'
import { useAsked } from '../useCalled'
import type { Edit, RichText } from './editor/richText'
import { filesLimit, filesOf, filesSize, filesToShed, largestAccepted, withoutFile } from './attachments'
import { size } from '../../../server/text/sizes.ts'
import type { Account } from '../../../server/api/accounts.ts'
import type { Draft } from '../../../server/api/compose.ts'
import type { Attachment } from '../../../server/api/files.ts'
import { providerOf } from '../../../server/mail/providers.ts'
import { linkMarkdown, pictureMarkdown } from '../../../server/text/markdown.ts'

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
  apply: (edit: Edit) => string
  textFinished: () => Promise<void>
}

export function useComposerFiles({ attaching, draft, setDraft, latest, sendingAccount, arrived, unqueue, setError, unask, ownEnd, apply, textFinished }: Scope) {
  const [coming, setComing] = useState(attaching ? [attaching.names] : [])
  const arriving = coming.flat()
  const arrive = (names: string[]) => setComing((all) => all.filter((others) => others !== names))
  const [uploading, setUploading] = useState<Attachment[]>([])
  const picker = useFilePicker(attach, { multiple: true })

  function refuse(error: string) {
    unqueue()
    setError(error)
  }

  useEffect(() => {
    let closed = false
    attaching?.files.then((files) => {
      if (closed) return
      arrive(attaching.names)
      if (files instanceof Error) return refuse(t('The attachments could not be added: {error}', { error: files.message }))
      arrived(latest.current, { ...latest.current, attachments: [...files, ...latest.current.attachments] })
      setDraft((d) => ({ ...d, attachments: [...files, ...d.attachments] }))
    })
    return () => {
      closed = true
    }
  }, [])

  const hasFiles = draft.attachments.length > 0
  const [largest, setLargest] = useState<{ accountId: string; largest: number | null }>()
  useAsked(hasFiles ? () => largestAccepted(draft.accountId) : null, [draft.accountId, hasFiles], (l) => setLargest({ accountId: draft.accountId, largest: l }))
  const serverSaid = largest?.accountId === draft.accountId ? largest.largest : undefined
  const total = filesSize(draft)
  const limit = filesLimit(serverSaid)
  const tooLarge = total > limit

  const cloud = sendingAccount ? providerOf(sendingAccount).cloud : null
  const canShare = Boolean(cloud)
  const [unshared, setUnshared] = useState<{ error: ServerError; files: Attachment[] } | null>(null)
  const [inside, setInside] = useState(false)

  const overLimit = filesToShed(draft, limit)

  async function shareAsLinks(files = overLimit) {
    unask()
    setUnshared(null)
    setUploading((u) => [...u, ...files])
    for (const [i, file] of files.entries()) {
      try {
        const { link, scope } = await call('POST /api/cloud/upload', { account: draft.accountId, filename: file.filename, contentType: file.contentType, content: file.content })
        await textFinished()
        if (scope === 'organization') setInside(true)
        setDraft((d) => {
          const at = ownEnd(d.text)
          const above = d.text.slice(0, at).trimEnd()
          const line = `${linkMarkdown(file.filename, link)} (${size(file.size, { t, locale })})`
          return withoutFile({ ...d, text: `${above}${above ? '\n\n' : ''}${line}${d.text.slice(at) || '\n'}` }, file)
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
  const removeFile = (file: Attachment) => setDraft((d) => withoutFile(d, file))

  async function bringIn(files: File[], put: (read: Attachment[]) => void | Promise<void>) {
    const names = files.map((f) => f.name)
    setComing((all) => [...all, names])
    const results = await Promise.allSettled(files.map(readFile))
    await put(results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])))
    arrive(names)
    const unread = names.filter((_, i) => results[i].status === 'rejected')
    if (unread.length) refuse(t('Couldn’t attach {files}.', { files: listed(unread) }))
  }

  function attach(list: FileList | File[]) {
    bringIn([...list], add)
  }

  const [viewing, setViewing] = useState<{ files: Shown[]; at: number } | null>(null)
  function previewOf(file: Attachment) {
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
  function openFileMenu(e: MouseEvent, file: Attachment) {
    const preview = previewOf(file)
    open(e, [
      ...(preview ? [{ id: 'file-look', label: t('Preview'), group: '', keys: 'Space', run: preview }] : []),
      { id: 'file-remove', label: t('Remove attachment'), group: '', run: () => removeFile(file) },
      ...(canShare && !uploading.includes(file)
        ? [{ id: 'file-share', label: t('Share as a link to your {cloud}', { cloud }), group: '', run: () => void shareAsLinks([file]) }]
        : []),
    ])
  }

  const pictures = useRef(new Map<string, string>())
  const imageSrc = (src: string) => {
    if (pictures.current.has(src)) return pictures.current.get(src)
    const file = latest.current.attachments.find((a) => a.cid && `cid:${a.cid}` === src)
    return file?.content ? dataUrlOf(file) : undefined
  }

  function insertFiles(list: FileList | File[], area: RichText) {
    const all = [...list]
    const images = all.filter((f) => f.type.startsWith('image/'))
    if (all.length > images.length) attach(all.filter((f) => !images.includes(f)))
    if (images.length) bringIn(images, (read) => putInText(read, area))
  }

  async function putInText(images: Attachment[], area: RichText) {
    await textFinished()
    if (!images.length) return
    const added = images.map((a) => ({ ...a, cid: `${crypto.randomUUID()}@dispatch` }))
    add(added)
    for (const a of added) pictures.current.set(`cid:${a.cid}`, dataUrlOf(a))
    const insert = added.map((a) => pictureMarkdown(a.filename, `cid:${a.cid}`)).join('\n')
    apply({ from: area.selectionStart, to: area.selectionEnd, insert })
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
    picker, fileMenu, openFileMenu, removeFile, previewOf, viewing, stopViewing, arriving, uploading, waiting: arriving.length > 0 || uploading.length > 0,
    serverSaid, total, limit, tooLarge, canShare, cloud, unshared, inside, overLimit, shareAsLinks,
    attach, imageSrc, insertFiles, filesOver, setFilesOver, dropping,
  }
}

import type * as React from 'react'
import { useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import { call, type ServerError } from '../api'
import { useContextMenu } from '../components/ContextMenu'
import { carriesFiles, readFile } from '../files'
import { useFilePicker } from '../useFilePicker'
import { t } from '../i18n'
import { useAsked } from '../useCalled'
import { type RichText } from './Editor'
import { filesLimit, filesOf, filesSize, largestOf } from './largest'
import { size } from '../sizes'
import type { Edit } from './rich'
import type { Account } from '../../../server/api/accounts.js'
import type { Attachment, Draft } from '../../../server/api/compose.js'
import { providerOf } from '../../../server/mail/providers.ts'
import { linkMarkdown, pictureMarkdown } from '../../../server/mail/markdown.ts'

/** A forward's files while they load: their names are known at once; sending, sending later and closing wait for the promise. */
export type Attaching = { names: string[]; files: Promise<Attachment[] | Error> }

type Scope = {
  attaching?: Attaching
  draft: Draft
  setDraft: React.Dispatch<React.SetStateAction<Draft>>
  latest: React.RefObject<Draft>
  own: Account | undefined
  /** Tells the draft's saving that a forward's files are in. */
  arrived: (d: Draft, withFiles: Draft) => void
  /** Drops the action waiting for files, which then never runs. */
  unqueue: () => void
  setError: (error: string) => void
  /** Dismisses the question asked before sending. */
  unask: () => void
  /** Offset where the user's own text ends, above the signature. */
  ownEnd: (text: string) => number
  apply: (edit: Edit) => void
}

/** The draft's files: a forward's arriving, attaching, inline images, the server's size limit, and sending large ones as links. */
export function useComposerFiles({ attaching, draft, setDraft, latest, own, arrived, unqueue, setError, unask, ownEnd, apply }: Scope) {
  const [arriving, setArriving] = useState(attaching?.names ?? [])
  // Files being uploaded to the account's Drive or OneDrive to be sent as links; sending waits for them like for arriving files.
  const [uploading, setUploading] = useState<Attachment[]>([])
  const picker = useFilePicker(attach, { multiple: true })

  useEffect(() => {
    let closed = false
    attaching?.files.then((files) => {
      if (closed) return
      setArriving([])
      // Drop the queued action: nothing is sent without its files unless the user asks again.
      if (files instanceof Error) {
        unqueue()
        return setError(t('The attachments could not be added: {error}', { error: files.message }))
      }
      // An untouched forward is still unchanged once its files are in, so there is nothing new to save.
      arrived(latest.current, { ...latest.current, attachments: [...files, ...latest.current.attachments] })
      setDraft((d) => ({ ...d, attachments: [...files, ...d.attachments] }))
    })
    return () => {
      closed = true
    }
  }, [])

  // The account server's size limit, fetched once there are files; undefined until it answers.
  const hasFiles = draft.attachments.length > 0
  const [largest, setLargest] = useState<{ accountId: string; largest: number | null }>()
  useAsked(hasFiles ? () => largestOf(draft.accountId) : null, [draft.accountId, hasFiles], (l) => setLargest({ accountId: draft.accountId, largest: l }))
  const serverSaid = largest?.accountId === draft.accountId ? largest.largest : undefined
  const total = filesSize(draft)
  const limit = filesLimit(serverSaid)
  const tooLarge = total > limit

  // Files too large to send are uploaded to the account's Drive or OneDrive and replaced in the text by a link, if the
  // account allows it (the `uploads` permission). `inside`: the link opens only for the organisation's people.
  const cloud = own ? providerOf(own).cloud : null
  const canShare = Boolean(cloud)
  const [unshared, setUnshared] = useState<{ error: ServerError; files: Attachment[] } | null>(null)
  const [inside, setInside] = useState(false)

  /** The largest files, taken in order until the remaining total fits the server's limit. */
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

  /** Uploads `files` to the account's Drive or OneDrive one at a time, inserting each link above the signature as it completes. */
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
          const line = `${linkMarkdown(file.filename, link)} (${size(file.size)})`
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
  /** Removes the attachment at index `at` in the draft's attachments. */
  const removeFile = (at: number) => setDraft((d) => ({ ...d, attachments: d.attachments.filter((_, i) => i !== at) }))

  async function attach(list: FileList | File[] | null) {
    add(await Promise.all([...(list ?? [])].map(readFile)))
  }

  const { open, menu: fileMenu } = useContextMenu()
  /** The right-click menu of the attachment at index `at`. */
  const openFileMenu = (e: MouseEvent, at: number) =>
    open(e, [
      { id: 'file-remove', label: t('Remove attachment'), group: '', run: () => removeFile(at) },
      ...(canShare && !uploading.includes(draft.attachments[at])
        ? [{ id: 'file-share', label: t('Share as a link to your {cloud}', { cloud }), group: '', run: () => void shareAsLinks([draft.attachments[at]]) }]
        : []),
    ])

  // Data URLs of images just inserted into the text, so they display before the draft state has the attachments.
  const pictures = useRef(new Map<string, string>())
  const imageSrc = (src: string) => {
    if (pictures.current.has(src)) return pictures.current.get(src)
    const file = latest.current.attachments.find((a) => a.cid && `cid:${a.cid}` === src)
    return file?.content ? `data:${file.contentType};base64,${file.content}` : undefined
  }

  /** Inserts pasted or dropped images inline at the caret; other files are attached. */
  async function putIn(list: FileList | File[], area: RichText) {
    const all = [...list]
    const images = all.filter((f) => f.type.startsWith('image/'))
    if (all.length > images.length) attach(all.filter((f) => !images.includes(f)))
    if (!images.length) return
    const { selectionStart: from, selectionEnd: to } = area
    const added = await Promise.all(images.map(async (f) => ({ ...(await readFile(f)), cid: `${crypto.randomUUID()}@dispatch` })))
    add(added)
    for (const a of added) pictures.current.set(`cid:${a.cid}`, `data:${a.contentType};base64,${a.content}`)
    const insert = added.map((a) => pictureMarkdown(a.filename, `cid:${a.cid}`)).join('\n')
    apply({ from, to, insert, select: [from + insert.length, from + insert.length] })
  }

  // Files dragged anywhere over the composer highlight it and are attached when dropped; images dropped on the text go inline instead.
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
    picker, fileMenu, openFileMenu, removeFile, arriving, uploading, waiting: arriving.length > 0 || uploading.length > 0,
    serverSaid, total, limit, tooLarge, canShare, cloud, unshared, inside, overLimit, shareAsLinks,
    attach, imageSrc, putIn, filesOver, setFilesOver, dropping,
  }
}

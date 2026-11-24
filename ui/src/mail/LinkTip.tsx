import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { call } from '../api'
import { clamp } from '../../../server/numbers.ts'
import type { LinkPreview } from '../../../server/api/feeds.js'

const REST_BEFORE_PREVIEW_MS = 400

function usePreview(url: string, wanted: boolean) {
  const [shown, setShown] = useState<{ url: string; preview: LinkPreview } | null>(null)
  useEffect(() => {
    if (!wanted) return
    let gone = false
    const timer = setTimeout(() => {
      call('GET /api/feeds/preview', { url }).then(({ preview }) => !gone && preview && setShown({ url, preview }), () => {})
    }, REST_BEFORE_PREVIEW_MS)
    return () => ((gone = true), clearTimeout(timer))
  }, [url, wanted])
  return shown?.url === url ? shown.preview : null
}

export function LinkTip({ url, x, y, note, previews }: { url: string; x: number; y: number; note?: boolean; previews: boolean }) {
  const tip = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: x + 14, top: y + 20 })
  const preview = usePreview(url, previews && !note)
  useLayoutEffect(() => {
    const box = tip.current?.getBoundingClientRect()
    const width = box?.width ?? 0
    const height = box?.height ?? 0
    setAt({
      left: clamp(x + 14, 8, window.innerWidth - width - 8),
      top: y + 20 + height > window.innerHeight - 8 ? Math.max(8, y - height - 10) : y + 20,
    })
  }, [url, x, y, preview])
  if (note)
    return (
      <div ref={tip} className="link-tip" style={at}>
        <p className="link-status footnote-tip">{url}</p>
      </div>
    )
  return (
    <div ref={tip} className={preview ? 'link-tip link-card' : 'link-tip'} style={at}>
      {preview && <LinkCard preview={preview} />}
      <LinkAddress url={url} className="link-status" />
    </div>
  )
}

function LinkCard({ preview }: { preview: LinkPreview }) {
  const [broken, setBroken] = useState<string[]>([])
  const shows = (src: string | null): src is string => Boolean(src) && !broken.includes(src!)
  const hide = (src: string) => () => setBroken((b) => [...b, src])
  return (
    <>
      {shows(preview.image) && <img className="link-card-image" src={preview.image} alt="" referrerPolicy="no-referrer" onError={hide(preview.image)} />}
      <div className="link-card-text">
        <p className="link-card-site">
          {shows(preview.icon) && <img src={preview.icon} alt="" referrerPolicy="no-referrer" onError={hide(preview.icon)} />}
          {preview.site}
        </p>
        <p className="link-card-title">{preview.title}</p>
        {preview.description && <p className="link-card-description">{preview.description}</p>}
      </div>
    </>
  )
}

export function LinkAddress({ url, className }: { url: string; className: string }) {
  let site = url
  let rest = ''
  try {
    const parsed = new URL(url)
    site = parsed.hostname
    rest = `${parsed.pathname === '/' ? '' : parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
  }
  return (
    <p className={className} title={url}>
      <span className="site">{site}</span>
      <span className="rest">{rest}</span>
    </p>
  )
}

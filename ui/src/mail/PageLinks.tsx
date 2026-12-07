import { ArrowUpRight, Globe } from 'lucide-react'
import { useEffect, useState } from 'react'
import { feedPageIconUrl } from '../api'
import { tx } from '../i18n'
import { titled, useKey } from '../keys'
import { pageLink } from './reading'
import type { Props } from './Reader'
import { shownAddress, shownHost } from '../../../server/net/hosts.ts'
import type { Message, Summary } from '../../../server/api/mail.js'

function PageIcon({ uid, fallback = false }: { uid: number; fallback?: boolean }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => void setFailed(false), [uid])
  if (failed) return fallback ? <Globe size={18} className="linked-page-icon" /> : null
  return <img className="page-icon" src={feedPageIconUrl(uid)} alt="" onError={() => setFailed(true)} />
}

const Site = ({ url }: { url: string }) => <span className="host">{shownHost(url)}</span>

export function PageLinks({ summary, message, onOpenLink, onMenu }: { summary: Summary; message: Message; onMenu: (url: string, x: number, y: number) => void } & Pick<Props, 'onOpenLink'>) {
  const key = useKey()
  const linkTo = (url: string) => pageLink(url, key('browser'), onOpenLink, (e) => (e.preventDefault(), onMenu(url, e.clientX, e.clientY)))
  const page = message.external ?? message.link
  const externalAddress = message.external ? shownAddress(message.external) : ''
  return (
    <>
      {message.external ? (
        <a className="linked-page" {...linkTo(message.external)}>
          <PageIcon uid={summary.uid} fallback />
          <span className="linked-page-text">
            <span className="host">{shownHost(message.external)}</span>
            {externalAddress !== shownHost(message.external) && <span className="address">{externalAddress}</span>}
          </span>
          <ArrowUpRight size={18} />
        </a>
      ) : (
        page && (
          <a className="item-link" {...linkTo(page)}>
            <PageIcon uid={summary.uid} />
            {tx('Read on {site}', { site: <Site key="site" url={page} /> })}
            <ArrowUpRight size={14} />
          </a>
        )
      )}
      {message.action && (
        <a className="item-link" href={message.action.url} target="_blank" rel="noopener noreferrer" title={titled(message.action.url, key('browser'))} onContextMenu={(e) => (e.preventDefault(), onMenu(message.action!.url, e.clientX, e.clientY))}>
          {message.action.name || tx('View page on {site}', { site: <Site key="site" url={message.action.url} /> })}
          <ArrowUpRight size={14} />
        </a>
      )}
    </>
  )
}

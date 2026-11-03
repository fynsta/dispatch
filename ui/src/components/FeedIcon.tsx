import { Rss } from 'lucide-react'
import { useState } from 'react'
import { feedIconUrl } from '../api'

/** The feed's site icon, or the generic feed icon when it has none or fails to load. */
export function FeedIcon({ id, icon, size = 15 }: { id: string; icon?: string | null; size?: number }) {
  const [failed, setFailed] = useState(false)
  if (!icon || failed) return <Rss size={size} />
  return <img className="feed-icon" src={feedIconUrl(id, icon)} width={size} height={size} alt="" onError={() => setFailed(true)} />
}

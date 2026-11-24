import { Rss } from 'lucide-react'
import { useState } from 'react'
import { feedIconUrl } from '../api'

export function FeedIcon({ id, icon, size = 15 }: { id: string; icon?: string | null; size?: number }) {
  const [failed, setFailed] = useState(false)
  if (!icon || failed) return <Rss size={size} />
  return <img className="feed-icon" src={feedIconUrl(id, icon)} width={size} height={size} alt="" onError={() => setFailed(true)} />
}

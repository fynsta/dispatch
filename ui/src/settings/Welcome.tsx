import { ArrowRight } from 'lucide-react'
import type { ComponentProps, CSSProperties, FormEvent, ReactNode } from 'react'
import { titled } from '../keys'

type WelcomeStartProps = {
  field: ComponentProps<'input'>
  action: string
  working: string
  busy: boolean
  ready: boolean
  onSubmit: (e: FormEvent) => void
  children?: ReactNode
}

export function WelcomeStart({ field, action, working, busy, ready, onSubmit, children }: WelcomeStartProps) {
  return (
    <form className="welcome-start" onSubmit={onSubmit}>
      <WelcomeArt />
      <div className="text-frame welcome-field">
        <input {...field} className="text-frame-input" autoFocus />
        <button className="go" aria-label={busy ? working : action} title={titled(action, '↵')} disabled={busy || !ready}>
          {busy ? <span className="spinner inline" /> : <ArrowRight size={17} />}
        </button>
      </div>
      {children}
    </form>
  )
}

function WelcomeArt() {
  return (
    <div className="welcome-art" aria-hidden="true">
      <svg className="welcome-letter" viewBox="0 0 320 200">
        <rect x="2" y="2" width="316" height="196" rx="14" />
        <path className="flap" d="M8 10 160 112 312 10" />
        <path className="lines" d="M96 140h128M96 156h96M96 172h112" />
      </svg>
      <svg className="welcome-stamp" viewBox="119 119 786 786">
        <path
          fill="#245acb"
          d="M153.6 119.47H183.47A34.13 34.13 0 0 0 251.73 119.47H281.6A34.13 34.13 0 0 0 349.87 119.47H379.73A34.13 34.13 0 0 0 448 119.47H477.87A34.13 34.13 0 0 0 546.13 119.47H576A34.13 34.13 0 0 0 644.27 119.47H674.13A34.13 34.13 0 0 0 742.4 119.47H772.27A34.13 34.13 0 0 0 840.53 119.47H870.4A34.13 34.13 0 0 0 904.53 153.6V183.47A34.13 34.13 0 0 0 904.53 251.73V281.6A34.13 34.13 0 0 0 904.53 349.87V379.73A34.13 34.13 0 0 0 904.53 448V477.87A34.13 34.13 0 0 0 904.53 546.13V576A34.13 34.13 0 0 0 904.53 644.27V674.13A34.13 34.13 0 0 0 904.53 742.4V772.27A34.13 34.13 0 0 0 904.53 840.53V870.4A34.13 34.13 0 0 0 870.4 904.53H840.53A34.13 34.13 0 0 0 772.27 904.53H742.4A34.13 34.13 0 0 0 674.13 904.53H644.27A34.13 34.13 0 0 0 576 904.53H546.13A34.13 34.13 0 0 0 477.87 904.53H448A34.13 34.13 0 0 0 379.73 904.53H349.87A34.13 34.13 0 0 0 281.6 904.53H251.73A34.13 34.13 0 0 0 183.47 904.53H153.6A34.13 34.13 0 0 0 119.47 870.4V840.53A34.13 34.13 0 0 0 119.47 772.27V742.4A34.13 34.13 0 0 0 119.47 674.13V644.27A34.13 34.13 0 0 0 119.47 576V546.13A34.13 34.13 0 0 0 119.47 477.87V448A34.13 34.13 0 0 0 119.47 379.73V349.87A34.13 34.13 0 0 0 119.47 281.6V251.73A34.13 34.13 0 0 0 119.47 183.47V153.6A34.13 34.13 0 0 0 153.6 119.47Z"
        />
        <path fill="#ffffff" fillRule="evenodd" d="M204.8 204.8H819.2V819.2H204.8Z M221.87 221.87V802.13H802.13V221.87Z" />
        <path fill="#ffffff" d="M384 341.33H486.4A170.67 170.67 0 0 1 486.4 682.67H384A17.07 17.07 0 0 1 366.93 665.6V358.4A17.07 17.07 0 0 1 384 341.33Z" />
      </svg>
      <svg className="welcome-postmark" viewBox="0 0 210 76">
        <circle style={{ '--i': 0 } as CSSProperties} pathLength="1" cx="44" cy="38" r="27" transform="rotate(150 44 38)" />
        <circle style={{ '--i': 1 } as CSSProperties} pathLength="1" cx="44" cy="38" r="21" transform="rotate(150 44 38)" />
        {[28, 38, 48].map((y, i) => (
          <path key={y} style={{ '--i': i + 2 } as CSSProperties} pathLength="1" d={`M80 ${y}q5-4 10 0t10 0t10 0t10 0t10 0t10 0t10 0t10 0t10 0t10 0t10 0t10 0`} />
        ))}
      </svg>
      <p className="welcome-name">Dispatch</p>
    </div>
  )
}

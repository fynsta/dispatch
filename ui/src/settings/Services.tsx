import { Mail } from 'lucide-react'
import aol from '../logos/aol.svg'
import fastmail from '../logos/fastmail.svg'
import gmx from '../logos/gmx.svg'
import icloud from '../logos/icloud.svg'
import webde from '../logos/webde.svg'
import yahoo from '../logos/yahoo.svg'

/** Who keeps an account's mail, as the next step after the address shows it: Google, Microsoft, a host Dispatch knows, or any other. */
export type Service = 'google' | 'microsoft' | 'icloud' | 'yahoo' | 'aol' | 'fastmail' | 'gmx' | 'webde' | 'other'

export const SERVICE_NAMES: Record<Service, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
  icloud: 'iCloud',
  yahoo: 'Yahoo',
  aol: 'AOL',
  fastmail: 'Fastmail',
  gmx: 'GMX',
  webde: 'WEB.DE',
  other: 'IMAP',
}

// The other hosts' marks, from Simple Icons and Wikimedia Commons (each file names its source), and how much of the
// tile each fills: a wordmark nearly its width, a sign less.
const LOGOS: Partial<Record<Service, { src: string; fills: number }>> = {
  icloud: { src: icloud, fills: 0.62 },
  yahoo: { src: yahoo, fills: 0.8 },
  aol: { src: aol, fills: 0.72 },
  fastmail: { src: fastmail, fills: 0.62 },
  gmx: { src: gmx, fills: 0.72 },
  webde: { src: webde, fills: 0.62 },
}

/** The service's mark, on a tile `size` points square. */
export function ServiceIcon({ service, size = 56 }: { service: Service; size?: number }) {
  const logo = LOGOS[service]
  return (
    <span className={`service-icon ${service}`} style={{ width: size, height: size }} aria-hidden="true">
      {service === 'google' ? (
        <svg viewBox="0 0 48 48" width={size * 0.55} height={size * 0.55}>
          <path fill="#ea4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
          <path fill="#4285f4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
          <path fill="#fbbc05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
          <path fill="#34a853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
        </svg>
      ) : service === 'microsoft' ? (
        <svg viewBox="0 0 23 23" width={size * 0.5} height={size * 0.5}>
          <rect x="1" y="1" width="10" height="10" fill="#f25022" />
          <rect x="12" y="1" width="10" height="10" fill="#7fba00" />
          <rect x="1" y="12" width="10" height="10" fill="#00a4ef" />
          <rect x="12" y="12" width="10" height="10" fill="#ffb900" />
        </svg>
      ) : logo ? (
        <img src={logo.src} alt="" width={size * logo.fills} />
      ) : (
        <Mail size={size * 0.46} />
      )}
    </span>
  )
}

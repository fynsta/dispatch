export type HostId = 'icloud' | 'yahoo' | 'aol' | 'fastmail' | 'gmx' | 'webde'

type Host = { name: string; imap: string[]; appPassword?: boolean; url?: string }

/**
 * Hosts known by their IMAP server: their name, the window's icon, and whether mail apps sign in with a password generated
 * for the app (`appPassword`) rather than the website's, made at `url`.
 */
export const HOSTS: Record<HostId, Host> = {
  icloud: { name: 'iCloud', imap: ['imap.mail.me.com'], appPassword: true, url: 'https://account.apple.com/' },
  yahoo: { name: 'Yahoo', imap: ['imap.mail.yahoo.com'], appPassword: true, url: 'https://login.yahoo.com/account/security' },
  aol: { name: 'AOL', imap: ['imap.aol.com'], appPassword: true, url: 'https://login.aol.com/account/security' },
  fastmail: { name: 'Fastmail', imap: ['imap.fastmail.com'], appPassword: true },
  gmx: { name: 'GMX', imap: ['imap.gmx.net', 'imap.gmx.com'] },
  webde: { name: 'WEB.DE', imap: ['imap.web.de'] },
}

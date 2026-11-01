import { lookup } from 'node:dns'
import { BlockList, isIP } from 'node:net'
import type { LookupFunction } from 'node:net'
import { Agent, fetch } from 'undici'
import type { RequestInit } from 'undici'
import { t } from './words.ts'

/*
 * Addresses that come from mail or from a site (an unsubscribe link, a feed's icon) may only reach the internet, never
 * this Mac or the network it is on.
 */

const PRIVATE = new BlockList()
// Beside the private ranges, those that are for no one on the internet: the protocol's own (192.0.0.0/24), benchmarks, multicast, and what is held back.
for (const [address, prefix] of ([['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as [string, number][])) {
  PRIVATE.addSubnet(address, prefix, 'ipv4')
}
// IPv4 addresses written as IPv6 (::ffff:10.0.0.1) are held to the IPv4 rules.
for (const [address, prefix] of ([['::', 127], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['2001::', 32]] as [string, number][])) PRIVATE.addSubnet(address, prefix, 'ipv6')

/**
 * The 16 bytes of an IPv6 address as written (with :: and a dotted end), or null.
 */
function bytesOf(address: string) {
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(address)
  const v4 = dotted ? dotted[2].split('.').map(Number) : []
  const text = dotted ? `${dotted[1]}0:0` : address
  const [head, tail, more] = text.split('::')
  if (more !== undefined) return null
  const groups = (part: string | undefined) => (part ? part.split(':').map((g) => parseInt(g, 16)) : [])
  const [before, after] = [groups(head), groups(tail)]
  const missing = 16 / 2 - before.length - after.length
  if ((tail === undefined && missing !== 0) || missing < 0 || [...before, ...after].some((g) => !(g >= 0 && g <= 0xffff))) return null
  const all = tail === undefined ? before : [...before, ...Array(missing).fill(0), ...after]
  const bytes = all.flatMap((g) => [g >> 8, g & 255])
  if (dotted) bytes.splice(12, 4, ...v4)
  return bytes
}

/**
 * The IPv4 address an IPv6 one carries for a gateway to the IPv4 internet: NAT64 (64:ff9b::/96), 6to4 (2002::/16) and the deprecated ::a.b.c.d; null for others.
 */
function carried(address: string) {
  const b = bytesOf(address)
  if (!b) return null
  const zeros = (from: number, to: number) => b.slice(from, to).every((x) => x === 0)
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zeros(4, 12)) return b.slice(12).join('.')
  if (b[0] === 0x20 && b[1] === 0x02) return b.slice(2, 6).join('.')
  if (zeros(0, 12) && !zeros(12, 16)) return b.slice(12).join('.')
  return null
}

/** Whether an address, of the `family` ('IPv4', 4, 'IPv6' or 6) it is in, is this Mac's or its network's. */
export function isPrivate(address: string, family: string | number) {
  if (!String(family).endsWith('6')) return PRIVATE.check(address, 'ipv4')
  const inside = carried(address)
  return PRIVATE.check(address, 'ipv6') || (inside !== null && PRIVATE.check(inside, 'ipv4'))
}

const refused = () => Object.assign(new Error(t('That address is inside your own network.')), { code: 'PRIVATE' })

/**
 * Whether a web address names a place inside: a private address by number, or this Mac or its network by name. A name's
 * addresses are not known here; `publicLookup` checks them.
 */
export function pointsInside(url: string | URL) {
  let host: string
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, '')
  } catch {
    return true
  }
  if (isIP(host)) return isPrivate(host, isIP(host))
  return !host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')
}

/**
 * Looks up a host as `dns.lookup` does, failing with the code PRIVATE if any of its addresses is private. Given to a
 * connection as its `lookup`, it checks the addresses the connection is made to, so a name cannot answer one way to a
 * check and another to the connection. An address by number is connected to without a lookup: see `pointsInside`.
 */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, options, (error, address, family) => {
    if (error) return callback(error, '')
    const all = Array.isArray(address) ? address : [{ address, family: family as number }]
    if (all.some((a) => isPrivate(a.address, a.family))) return callback(refused(), '')
    callback(null, address, family)
  })
}

const internet = new Agent({ connect: { lookup: publicLookup } })

/**
 * `fetch`, to the internet only, failing with the code PRIVATE for a place inside. It follows no redirect: each place a
 * caller is sent on to is fetched with this again, and so checked.
 */
export async function fetchPublic(url: string | URL, init: RequestInit = {}) {
  if (pointsInside(url)) throw refused()
  return fetch(url, { ...init, redirect: 'manual', dispatcher: internet }).catch((error) => {
    throw error.cause?.code === 'PRIVATE' ? error.cause : error
  })
}

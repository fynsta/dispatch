import { lookup } from 'node:dns'
import { BlockList, isIP } from 'node:net'
import type { LookupFunction } from 'node:net'
import { Agent, fetch } from 'undici'
import type { RequestInit } from 'undici'
import { t } from '../text/words.ts'
import { hostIn } from './hosts.ts'

const PRIVATE = new BlockList()
for (const [address, prefix] of ([['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as [string, number][])) {
  PRIVATE.addSubnet(address, prefix, 'ipv4')
}
for (const [address, prefix] of ([['::', 127], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['2001::', 32]] as [string, number][])) PRIVATE.addSubnet(address, prefix, 'ipv6')

function bytesOf(address: string) {
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(address)
  const v4 = dotted ? dotted[2].split('.').map(Number) : []
  const text = dotted ? `${dotted[1]}0:0` : address
  const [head, tail, more] = text.split('::')
  if (more !== undefined) return null
  const groups = (part: string | undefined) => (part ? part.split(':').map((group) => parseInt(group, 16)) : [])
  const [before, after] = [groups(head), groups(tail)]
  const missing = 16 / 2 - before.length - after.length
  if ((tail === undefined && missing !== 0) || missing < 0 || [...before, ...after].some((group) => !(group >= 0 && group <= 0xffff))) return null
  const all = tail === undefined ? before : [...before, ...Array(missing).fill(0), ...after]
  const bytes = all.flatMap((group) => [group >> 8, group & 255])
  if (dotted) bytes.splice(12, 4, ...v4)
  return bytes
}

function carried(address: string) {
  const bytes = bytesOf(address)
  if (!bytes) return null
  const zeros = (from: number, to: number) => bytes.slice(from, to).every((byte) => byte === 0)
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && zeros(4, 12)) return bytes.slice(12).join('.')
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return bytes.slice(2, 6).join('.')
  if (zeros(0, 12) && !zeros(12, 16)) return bytes.slice(12).join('.')
  return null
}

export function isPrivate(address: string, family: string | number) {
  if (!String(family).endsWith('6')) return PRIVATE.check(address, 'ipv4')
  const inside = carried(address)
  return PRIVATE.check(address, 'ipv6') || (inside !== null && PRIVATE.check(inside, 'ipv4'))
}

export function isLoopback(host: string) {
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase()
  return bare === 'localhost' || bare.endsWith('.localhost') || bare === '::1' || /^(?:::ffff:)?127\.\d+\.\d+\.\d+$/.test(bare)
}

export const isPrivateAddress = (host: string) => isIP(host) !== 0 && isPrivate(host, isIP(host))

const refused = () => Object.assign(new Error(t('That address is inside your own network.')), { code: 'PRIVATE' })

export function pointsInside(url: string | URL) {
  const host = hostIn(url)
  if (host === null) return true
  if (isIP(host)) return isPrivate(host, isIP(host))
  return !host || isLoopback(host) || host.endsWith('.local')
}

export const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, options, (error, address, family) => {
    if (error) return callback(error, '')
    const all = Array.isArray(address) ? address : [{ address, family: family as number }]
    if (all.some((resolved) => isPrivate(resolved.address, resolved.family))) return callback(refused(), '')
    callback(null, address, family)
  })
}

const internet = new Agent({ connect: { lookup: publicLookup } })

export async function fetchPublic(url: string | URL, init: RequestInit = {}) {
  if (pointsInside(url)) throw refused()
  return fetch(url, { ...init, redirect: 'manual', dispatcher: internet }).catch((error) => {
    throw error.cause?.code === 'PRIVATE' ? error.cause : error
  })
}

import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

/*
 * Addresses that come from mail or from a site (an unsubscribe link, a feed's icon) may only reach the internet, never
 * this Mac or the network it is on.
 */

const PRIVATE = new BlockList()
for (const [address, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]]) {
  PRIVATE.addSubnet(address, prefix, 'ipv4')
}
// IPv4 addresses written as IPv6 (::ffff:10.0.0.1) are held to the IPv4 rules.
for (const [address, prefix] of [['::', 127], ['fc00::', 7], ['fe80::', 10]]) PRIVATE.addSubnet(address, prefix, 'ipv6')

/** Whether an address, of the `family` ('IPv4', 4, 'IPv6' or 6) it is in, is this Mac's or its network's. */
export const isPrivate = (address, family) => PRIVATE.check(address, String(family).endsWith('6') ? 'ipv6' : 'ipv4')

/**
 * Whether a web address leads to the internet: not to an address by number, nor to a name, that is private. The name is
 * looked up here, so a name that changes its answer between this and the connection gets through; for what is only
 * fetched, never shown, that is enough.
 */
export async function reachesInternet(url) {
  let host
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, '')
  } catch {
    return false
  }
  if (isIP(host)) return !isPrivate(host, isIP(host))
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return false
  try {
    const found = await lookup(host, { all: true })
    return found.length > 0 && !found.some((a) => isPrivate(a.address, a.family))
  } catch {
    return false
  }
}

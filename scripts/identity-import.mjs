import { domainToASCII } from 'node:url'
import { parse } from 'tldts'

// Do not turn an agency's gov.uk profile, or a company's shared-host profile, into ownership of that host.
export function scopeOf(value, website = false) {
  let host
  try {
    const url = new URL(website ? value : `https://${value}`)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return null
    host = domainToASCII(url.hostname.toLowerCase().replace(/\.$/, ''))
  } catch { return null }
  const parts = parse(host, { allowPrivateDomains: true })
  if (!(parts.isIcann || parts.isPrivate) || !parts.domain || host.endsWith('.onion') || ['www.gov.uk', 'gov.uk', 'www.admin.ch', 'admin.ch', 'www.gv.at', 'gv.at'].includes(host)) return null
  // A P856 names a website, not all sibling departments/tenants on a shared administrative host.
  if (['gov.uk', 'admin.ch', 'gv.at'].some((d) => host.endsWith(`.${d}`))) {
    host = host.replace(/^www\./, '')
    return host === parts.domain ? null : { host, subdomains: true }
  }
  return { host: parts.domain, subdomains: true }
}

export function current(statement, day) {
  if (statement.rank === 'deprecated' || statement.mainsnak?.snaktype !== 'value') return false
  const time = (p) => (statement.qualifiers?.[p] ?? []).map((q) => q.datavalue?.value?.time?.slice(1, 11)).filter(Boolean)
  return !time('P582').some((d) => d < day) && !time('P580').some((d) => d > day)
}

const simplify = (name) => name.replace(/\s*\([^)]*\)\s*$/u, '').replace(/(?:,?\s+)(?:inc\.?|llc|ltd\.?|limited|ag|gmbh|plc|s\.?a\.?|se)$/iu, '').trim()

export function identityOf(entity, day) {
  if (!entity.id || !entity.lastrevid) throw new Error('An identity needs an entity revision')
  const names = [...new Set([
    ...Object.values(entity.labels ?? {}).map((l) => l.value),
    ...Object.values(entity.aliases ?? {}).flat().map((l) => l.value),
  ].flatMap((name) => [name, simplify(name)]).filter((n) => n.length >= 3 && n.length <= 80))]
  const assertions = []
  for (const property of ['P856', 'P13337']) for (const claim of entity.claims?.[property] ?? []) {
    if (!current(claim, day)) continue
    const value = claim.mainsnak.datavalue?.value
    if (typeof value !== 'string') continue
    const scope = scopeOf(value, property === 'P856')
    if (!scope) continue
    assertions.push({ ...scope, property, value, statement: claim.id, rank: claim.rank,
      qualifiers: claim.qualifiers ?? {}, references: claim.references ?? [] })
  }
  return { id: entity.id, revision: entity.lastrevid, name: entity.labels?.en?.value ?? entity.labels?.mul?.value ?? names[0],
    labels: entity.labels ?? {}, aliases: entity.aliases ?? {}, names, assertions }
}

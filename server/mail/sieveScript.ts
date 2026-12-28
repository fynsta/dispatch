import { domainOf } from '../text/addresses.ts'
import { identities } from './identities.ts'
import * as sieve from './sieve.ts'
import { t } from '../text/words.ts'
import type { AutoReply } from '../api/mail.ts'
import type { Account } from '../accounts/accounts.ts'
import { tokens } from '../query.ts'
import * as mailFolders from './folders.ts'
import { ATTACHED } from './messages.ts'
import type { Rule } from './rules.ts'

const SCRIPT = 'dispatch'
const REPLY_DAYS = 4

type SieveState = { rules: Rule[]; autoReply: AutoReply | null; include?: string | null }

async function sieveState(account: Account): Promise<SieveState> {
  const text = await sieve.script(account, SCRIPT)
  const line = text?.match(/^# dispatch: (.*)$/m)?.[1]
  try {
    return { rules: [], autoReply: null, ...(line && JSON.parse(line)) }
  } catch {
    return { rules: [], autoReply: null }
  }
}

async function saveSieve(account: Account, change: Partial<SieveState>) {
  const state = { ...(await sieveState(account)), ...change }
  const can = await sieve.available(account)
  const addresses = (await identities(account)).map((i) => i.email)
  const paths = { archive: await mailFolders.folderFor(account, 'archive'), trash: await mailFolders.folderFor(account, 'trash'), spam: await mailFolders.folderFor(account, 'spam') }
  await sieve.putActive(account, SCRIPT, (active: string | null) => sieveScript({ ...state, include: active ?? state.include ?? null }, { extensions: can?.extensions ?? [], addresses, paths, domain: domainOf(account.email) }))
}

export const sieveRules = async (account: Account) => (await sieveState(account)).rules

export const saveSieveRules = (account: Account, rules: Rule[]) => saveSieve(account, { rules })

export async function sieveVacation(account: Account): Promise<AutoReply> {
  return (await sieveState(account)).autoReply ?? { enabled: false, subject: '', text: '', start: null, end: null, audience: 'all' }
}

export const setSieveVacation = (account: Account, reply: AutoReply) => saveSieve(account, { autoReply: reply })

export function sieveScript(
  { rules = [], autoReply = null, include = null }: Partial<SieveState>,
  { extensions, addresses = [], paths = {}, domain = '' }: { extensions: string[]; addresses?: string[]; paths?: { archive?: string | null; trash?: string | null; spam?: string | null }; domain?: string },
) {
  const needs: Set<string> = new Set()
  const blocks: string[] = []
  const reply = autoReply?.enabled && autoReply.text.trim() ? autoReply : null
  if (reply) {
    needs.add('vacation')
    const tests = []
    if (reply.start || reply.end) needs.add('date').add('relational')
    if (reply.start) tests.push(`currentdate :value "ge" "date" ${sieve.quote(reply.start)}`)
    if (reply.end) tests.push(`currentdate :value "le" "date" ${sieve.quote(reply.end)}`)
    if (reply.audience === 'organisation' && domain) tests.push(`address :domain :is "from" ${sieve.quote(domain)}`)
    const vacation = [`vacation :days ${REPLY_DAYS}`, ...(reply.subject ? [`:subject ${sieve.quote(reply.subject)}`] : []), ...(addresses.length ? [`:addresses [${addresses.map(sieve.quote).join(', ')}]`] : []), sieve.quote(reply.text)].join(' ')
    blocks.push(tests.length ? `if allof (${tests.join(', ')}) {\n  ${vacation};\n}` : `${vacation};`)
  }
  const marks = []
  const moves = []
  for (const { when, then } of rules) {
    const tests = [
      when.from && `header :contains "from" ${sieve.quote(when.from)}`,
      // Sieve's default comparator is case-insensitive.
      when.sender && `address :all :is "from" ${sieve.quote(when.sender)}`,
      when.senders && `address :all :is "from" [${when.senders.map(sieve.quote).join(', ')}]`,
      when.to && `header :contains ["to", "cc"] ${sieve.quote(when.to)}`,
      when.subject && `header :contains "subject" ${sieve.quote(when.subject)}`,
      ...(when.words ? (needs.add('body'), tokens(when.words).map(({ negated, key, value, raw }) => {
        const text = sieve.quote(key ? raw.replace(/^-/, '') : value)
        return `${negated ? 'not ' : ''}anyof (header :contains "subject" ${text}, body :text :contains ${text})`
      })) : []),
      when.unless && (needs.add('body'), `not anyof (${tokens(when.unless).flatMap(({ value }) => [`header :contains "subject" ${sieve.quote(value)}`, `body :text :contains ${sieve.quote(value)}`]).join(', ')})`),
      when.attachment && `header :contains "content-type" "${ATTACHED}"`,
    ].filter(Boolean)
    const flags = [then.read && '\\\\Seen', then.star && '\\\\Flagged'].filter(Boolean)
    const to = then.spam ? (paths.spam ?? paths.trash) : then.trash ? paths.trash : then.folder ?? (then.archive ? paths.archive : null)
    if ((then.trash || then.archive || then.spam) && !to) throw new Error(then.archive ? t('There is no Archive folder to move mail to.') : t('There is no Trash folder to move mail to.'))
    const test = `allof (${tests.join(', ')})`
    if (flags.length) {
      needs.add('imap4flags')
      marks.push(`if ${test} {\n  addflag "${flags.join(' ')}";\n}`)
    }
    if (then.forward) {
      needs.add('copy')
      marks.push(`if ${test} {\n  redirect :copy ${sieve.quote(then.forward)};\n}`)
    }
    if (to) {
      needs.add('fileinto')
      moves.push(`${moves.length ? 'elsif' : 'if'} ${test} {\n  fileinto ${sieve.quote(to)};\n}`)
    }
  }
  blocks.push(...marks, ...(moves.length ? [moves.join(' ')] : []))
  if (include) {
    needs.add('include')
    blocks.push(`include :personal ${sieve.quote(include)};`)
  }
  const missing = [...needs].filter((n) => !extensions.includes(n))
  if (missing.length) throw new Error(t('The mail server’s Sieve lacks {extensions}.', { extensions: missing.join(', ') }))
  return [
    '# Dispatch’s filters and auto-reply, which Dispatch writes whole from the line below: changes made here go when it next saves.',
    `# dispatch: ${JSON.stringify({ rules, autoReply, include })}`,
    ...(needs.size ? [`require [${[...needs].map(sieve.quote).join(', ')}];`] : []),
    ...blocks,
    '',
  ].join('\n')
}

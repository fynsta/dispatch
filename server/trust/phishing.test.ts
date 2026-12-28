import { simpleParser } from 'mailparser'
import { afterEach, describe, expect, it } from 'vitest'
import { setLanguage } from '../text/words.ts'
import { Incoming, readResults } from './incoming.ts'
import { deceptiveLinks } from './deceptive.ts'
import { claimedSender, hintsOf, looksLike, spamHintsOf } from './phishing.ts'
import { destinationOf } from './links.ts'

const gmail = { kind: 'google', email: 'me@gmail.com', imap: { host: 'imap.gmail.com' } }
const microsoft = { kind: 'microsoft', email: 'me@company.com', imap: { host: 'outlook.office365.com' } }
const uni = { kind: 'password', email: 'me@uni-nord.ch', imap: { host: 'imap.uni-nord.ch' } }
const plain = { kind: 'password', email: 'me@plain.invalid', imap: { host: 'imap.plain.invalid' } }

const incoming = (parsed, account = plain, own = []) => new Incoming(parsed, account, own)

const message = (headers, { from = 'Anna Schmidt <anna@example.org>', to = 'me@gmail.com', extra = [] } = {}) =>
  simpleParser([...headers, `From: ${from}`, `To: ${to}`, ...extra, 'Subject: Hello', 'Message-ID: <1@example.org>', '', 'Hi.'].join('\r\n'))

const hints = async (headers, options = {}, { account = gmail, known, own = [] } = {}) => hintsOf(incoming(await message(headers, options), account, own), known)

const google = (results) => [
  'Delivered-To: me@gmail.com',
  'Received: by 2002:a05:6a10:1234 with SMTP id x; Wed, 21 Oct 2026 01:02:03 -0700',
  'Received: from mail.example.org (mail.example.org. [192.0.2.1]) by mx.google.com with ESMTPS id y; Wed, 21 Oct 2026 01:02:02 -0700',
  `Authentication-Results: mx.google.com;\r\n       ${results.join(';\r\n       ')}`,
]

describe('provider URL wrappers', () => {
  it('does not treat a Google name in another domain as a redirect wrapper', () => {
    const url = 'https://google.com.attacker.net/url?q=https%3A%2F%2Fexample.org%2F'
    expect(destinationOf(url)).toBe(url)
  })
  it('unwraps Google and Microsoft URLs', () => {
    expect(destinationOf('https://www.google.com/url?q=https%3A%2F%2Fexample.org%2F')).toBe('https://example.org/')
    expect(destinationOf('https://nam01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.org%2F')).toBe('https://example.org/')
    let nested = 'https://example.org/'
    for (let depth = 0; depth < 20; depth++) nested = `https://nam01.safelinks.protection.outlook.com/?url=${encodeURIComponent(nested)}`
    expect(destinationOf(nested)).toContain('safelinks.protection.outlook.com')
  })
  it('unwraps a click tracker that carries the address in plain sight', () => {
    expect(destinationOf('https://tracking.inflection.io/38af/redirect?redirect=https://nginx.org/en/download.html?utm_source=inflection&utm_medium=email')).toBe('https://nginx.org/en/download.html?utm_source=inflection')
    expect(destinationOf('https://evil.example.net/redirect?redirect=https://nginx.org/')).toBe('https://evil.example.net/redirect?redirect=https://nginx.org/')
  })
  it('reads only the parameter the tracker follows', () => {
    expect(destinationOf('https://tracking.inflection.io/38af/redirect?a=https://nginx.org/&redirect=https://evil.example.net/')).toBe('https://evil.example.net/')
    expect(destinationOf('https://tracking.inflection.io/38af/page?redirect=https://nginx.org/')).toBe('https://tracking.inflection.io/38af/page?redirect=https://nginx.org/')
  })
})

describe('authentication', () => {
  it('reports a mark only with receiver-validated authority', async () => {
    const result = 'bimi=pass header.d=paypal.com header.selector=default policy.authority=pass'
    const parsed = await message(google(['dmarc=pass header.from=paypal.com', result]), { from: 'PayPal <mail@paypal.com>' })
    expect(incoming(parsed, gmail).mark()).toEqual({ domain: 'paypal.com', evidence: 'receiver-bimi' })
    expect(incoming(parsed, uni).mark()).toBe(null)
    for (const changed of [result.replace('authority=pass', 'authority=none'), result.replace('paypal.com', 'evil.com'), result.replace('bimi=pass', 'bimi=fail')]) {
      expect(incoming(await message(google(['dmarc=pass header.from=paypal.com', changed]), { from: 'PayPal <mail@paypal.com>' }), gmail).mark()).toBe(null)
    }
    expect(incoming(await message(google(['dmarc=fail header.from=paypal.com', result]), { from: 'PayPal <mail@paypal.com>' }), gmail).mark()).toBe(null)
    const forged = await message([...google(['dmarc=pass header.from=paypal.com']), `Authentication-Results: mx.google.com; ${result}`], { from: 'PayPal <mail@paypal.com>' })
    expect(incoming(forged, gmail).mark()).toBe(null)
  })
  it('says so when DMARC fails for the From domain', async () => {
    const found = await hints(google(['dkim=none', 'spf=softfail (google.com: domain of transitioning x@random.ru) smtp.mailfrom=x@random.ru', 'dmarc=fail (p=REJECT sp=REJECT dis=QUARANTINE) header.from=paypal.com']), {
      from: 'PayPal <service@paypal.com>',
    })
    expect(found).toEqual(['Your mail provider could not confirm that this came from paypal.com.'])
  })

  it('says so in the language Dispatch shows', async () => {
    setLanguage('de')
    try {
      const found = await hints(google(['dkim=none', 'dmarc=fail header.from=paypal.com']), { from: 'PayPal Support <service@paypa1-login.com>' })
      expect(found).toEqual(['Dein E-Mail-Anbieter konnte nicht bestätigen, dass sie von paypa1-login.com kommt.', 'Diese Nachricht gibt sich als PayPal aus, wurde aber von paypa1-login.com gesendet.'])
    } finally {
      setLanguage('en')
    }
  })

  it('says so when SPF fails and no DKIM signature passes', async () => {
    const results = ['spf=fail (google.com: domain of anna@example.org does not designate 203.0.113.9) smtp.mailfrom=anna@example.org', 'dmarc=none header.from=example.org']
    expect(await hints(google(['dkim=fail header.i=@example.org', ...results]))).toEqual(['Your mail provider could not confirm that this came from example.org.'])
    expect(await hints(google(['dkim=pass header.i=@example.org header.s=s1', ...results]))).toEqual([])
  })

  it('says so when the sender put an = in the SPF address', async () => {
    const found = await hints(google(['dkim=none', 'spf=fail smtp.mailfrom=a=b@example.org', 'dmarc=none header.from=example.org']))
    expect(found).toEqual(['Your mail provider could not confirm that this came from example.org.'])
  })

  it('says nothing when SPF fails only for another domain', async () => {
    expect(await hints(google(['spf=fail smtp.mailfrom=bounces@esp.example.net', 'dkim=none', 'dmarc=none header.from=example.org']))).toEqual([])
  })

  it('believes only the topmost header the provider added', async () => {
    const forged = 'Authentication-Results: mx.google.com.evil.ru; dmarc=pass header.from=paypal.com'
    const found = await hints([...google(['dkim=none', 'spf=fail smtp.mailfrom=paypal.com', 'dmarc=fail header.from=paypal.com']), forged], { from: 'PayPal <service@paypal.com>' })
    expect(found).toEqual(['Your mail provider could not confirm that this came from paypal.com.'])
    expect(await hints(['Received: from x by mx.google.com', 'Authentication-Results: spam.example.net; dmarc=fail header.from=example.org'])).toEqual([])
  })

  it('reads Microsoft’s verdict', async () => {
    const results = (compauth) =>
      `Authentication-Results: spf=fail (sender IP is 203.0.113.9) smtp.mailfrom=example.org; dkim=none (message not signed) header.d=none;dmarc=fail action=quarantine header.from=example.org;compauth=${compauth}`
    expect(await hints([results('fail reason=000')], {}, { account: microsoft })).toEqual(['Your mail provider could not confirm that this came from example.org.'])
    expect(await hints([results('pass reason=130')], {}, { account: microsoft })).toEqual([])
  })

  it('reads the verdict of other hosts by their domain', async () => {
    const below = ['Received: from mx.uni-nord.ch by mailstore.uni-nord.ch', 'Authentication-Results: mx.uni-nord.ch; dmarc=fail header.from=example.org', 'Received: from x by mx.uni-nord.ch']
    expect(await hints(below, {}, { account: uni })).toEqual(['Your mail provider could not confirm that this came from example.org.'])
    const onDelivery = ['Authentication-Results: rspamd.local; dmarc=fail header.from=example.org', 'Received: from x by mx.local']
    expect(await hints(onDelivery, {}, { account: uni })).toEqual(['Your mail provider could not confirm that this came from example.org.'])
    const written = ['Received: from x by mx.uni-nord.ch', 'Authentication-Results: mx.attacker.example; dmarc=fail header.from=example.org']
    expect(await hints(written, {}, { account: uni })).toEqual([])
  })

  it('flags failing mail even from people the user writes to', async () => {
    const found = await hints(google(['dkim=none', 'spf=fail smtp.mailfrom=anna@example.org', 'dmarc=fail header.from=example.org']), {}, { known: new Set(['anna@example.org']) })
    expect(found).toEqual(['Your mail provider could not confirm that this came from example.org.'])
  })

  it('reads results apart, without their comments', () => {
    expect(readResults(' mx.google.com;\r\n dkim=pass (2048-bit key (rsa)) header.i=@Example.org header.s=s1; spf=fail smtp.mailfrom=a@b.ru')).toEqual({
      authserv: 'mx.google.com',
      results: [
        { method: 'dkim', result: 'pass', props: { 'header.i': '@example.org', 'header.s': 's1' } },
        { method: 'spf', result: 'fail', props: { 'smtp.mailfrom': 'a@b.ru' } },
      ],
    })
    expect(readResults(' mx.example.net; none')).toEqual({ authserv: 'mx.example.net', results: [] })
  })
})

describe('mail that is fine', () => {
  it('says nothing about a mailing list’s mail', async () => {
    const found = await hints(
      [
        ...google([
          'dkim=fail header.i=@example.org',
          'dkim=pass header.i=@lists.debian.org header.s=smtpauto',
          'spf=pass (google.com: domain of bounce-debian-user=me=gmail.com@lists.debian.org) smtp.mailfrom="bounce-debian-user=me=gmail.com@lists.debian.org"',
          'dmarc=fail (p=NONE sp=NONE dis=NONE) header.from=example.org',
        ]),
        'List-Id: <debian-user.lists.debian.org>',
        'List-Unsubscribe: <mailto:debian-user-request@lists.debian.org?subject=unsubscribe>',
      ],
      { extra: ['Reply-To: debian-user@lists.debian.org'] },
    )
    expect(found).toEqual([])
  })

  it('says nothing about a newsletter that passes', async () => {
    const found = await hints(
      [...google(['dkim=pass header.i=@news.shop.example', 'spf=pass smtp.mailfrom=bounce@em.shop.example', 'dmarc=pass (p=REJECT) header.from=news.shop.example']), 'List-Unsubscribe: <https://shop.example/u>'],
      { from: 'Shop News <news@news.shop.example>', extra: ['Reply-To: help@zendesk.example'] },
    )
    expect(found).toEqual([])
  })

  it('says nothing about mail Gmail forwards to Microsoft', async () => {
    const found = await hints(
      [
        'Authentication-Results: spf=pass (sender IP is 209.85.220.41) smtp.mailfrom=gmail.com; dkim=pass (signature was verified) header.d=example.org;dmarc=pass action=none header.from=example.org;compauth=pass reason=100',
        'Received: from mail-sor-f41.google.com (209.85.220.41) by AM0PR01.outlook.office365.com',
      ],
      {},
      { account: microsoft },
    )
    expect(found).toEqual([])
  })

  it('says nothing about mail Microsoft forwards to Gmail', async () => {
    const found = await hints(
      google([
        'dkim=pass header.i=@example.org header.s=selector1',
        'arc=pass (i=1 spf=pass spfdomain=example.org dkim=pass dkdomain=example.org dmarc=pass fromdomain=example.org)',
        'spf=pass (google.com: domain of me+caf_=me=gmail.com@outlook.com designates 40.92.1.1 as permitted sender) smtp.mailfrom="me+caf_=me=gmail.com@outlook.com"',
        'dmarc=pass (p=QUARANTINE sp=QUARANTINE dis=NONE) header.from=example.org',
      ]),
    )
    expect(found).toEqual([])
  })

  it('says nothing about mail forwarded without a new bounce address', async () => {
    const found = await hints(google(['dkim=pass header.i=@example.org', 'spf=fail smtp.mailfrom=anna@example.org', 'dmarc=pass header.from=example.org']))
    expect(found).toEqual([])
  })

  it('says nothing about mail without authentication results', async () => {
    expect(await hints([])).toEqual([])
    expect(await hints([], { from: 'Apple <no_reply@email.apple.com>' })).toEqual([])
    expect(await hints([], { from: 'Microsoft account team <account-security-noreply@accountprotection.microsoft.com>' })).toEqual([])
    expect(await hints([], { from: 'Amazon.de <versandbestaetigung@amazon.de>' })).toEqual([])
  })
})

describe('the sender’s name', () => {
  it('requires an exact known domain', async () => {
    expect(await hints([], { from: 'Microsoft <help@office.co.uk>' })).toEqual(["This says it’s from Microsoft, but it was sent from office.co.uk."])
    expect(await hints([], { from: 'PayPal <help@paypal.test>' })).toEqual(["This says it’s from PayPal, but it was sent from paypal.test."])
    expect(await hints([], { from: 'Deutsche Bahn <help@db.com>' })).toEqual(["This says it’s from Deutsche Bahn, but it was sent from db.com."])
    expect(await hints([], { from: 'Sparkasse <help@sparkasse-banana.de>' })).toEqual(["This says it’s from Sparkasse, but it was sent from sparkasse-banana.de."])
  })
  it('says once that a sender poses as a brand', async () => {
    expect(await hints([], { from: 'Sparkasse <info@sparkasse-mail.example>' })).toEqual(["This says it’s from Sparkasse, but it was sent from sparkasse-mail.example."])
    expect(await hints([], { from: 'PayPal <service@paypa1.com>' })).toEqual(["This says it’s from PayPal, but it was sent from paypa1.com."])
  })

  it('says so when a brand’s name comes from somewhere else', async () => {
    expect(await hints([], { from: '"PayPal Support" <x@random.ru>' })).toEqual(["This says it’s from PayPal, but it was sent from random.ru."])
    expect(await hints([], { from: 'Apple ID Security Team <alert@mail.secure-login.example>' })).toEqual([
      "This says it’s from Apple ID, but it was sent from secure-login.example.",
    ])
  })

  it('says so when an address or domain in it is not the sender’s', async () => {
    expect(await hints([], { from: '"ceo@company.com" <boss.private@gmail.com>' })).toEqual(["This says it’s from ceo@company.com, but it was sent from gmail.com."])
    expect(await hints([], { from: '"Amazon.de Kundenservice" <x@random.ru>' })).toEqual(["This says it’s from amazon.de, but it was sent from random.ru."])
  })

  it.each([
    ['a name and its own address', '"anna@example.org" <anna@example.org>'],
    ['a list that passes on mail', "'anna@example.org' via Founders <founders@googlegroups.com>"],
    ['a brand among other words', 'MacRumors: Apple news <news@macrumors.com>'],
    ['a person', 'Paula Ing <paula@example.org>'],
  ])('says nothing about %s', async (_, from) => {
    expect(await hints([], { from })).toEqual([])
  })

  it('takes “in partnership with” another name for a claim', () => {
    expect(claimedSender('Gotogate in partnership with Booking.com', 'flightsonbooking.gotogate.support')).toBe(null)
    expect(claimedSender('Gotogate in Partnerschaft mit Booking.com', 'flightsonbooking.gotogate.support')).toBe(null)
    expect(claimedSender('PayPal in partnership with Booking.com', 'random.ru')).toBe('PayPal')
  })

  it('says nothing about the names of people the user writes to', async () => {
    expect(await hints([], { from: '"ceo@company.com" <boss.private@gmail.com>' }, { known: new Set(['boss.private@gmail.com']) })).toEqual([])
  })

  it('sees a brand written in lookalike letters', async () => {
    expect(await hints([], { from: '"PayPaI" <service@random.ru>' })).toEqual(["This says it’s from “PayPaI” (made to look like PayPal), but it was sent from random.ru."])
    expect(claimedSender('Р\u0430yPal Security Team', 'random.ru')).toBe('“Р\u0430yPal Security Team” (made to look like PayPal)')
    expect(claimedSender('Amaz0n Kundenservice', 'random.ru')).toBe('“Amaz0n Kundenservice” (made to look like Amazon)')
    expect(claimedSender('rnicrosoft 365', 'random.ru')).toBe('“rnicrosoft 365” (made to look like Microsoft 365)')
    expect(claimedSender('P@yPal', 'random.ru')).toBe('“P@yPal” (made to look like PayPal)')
    expect(claimedSender('Ápple ID', 'random.ru')).toBe('“Ápple ID” (made to look like Apple ID)')
  })

  it('sees a brand split up by spaces or invisible characters', () => {
    expect(claimedSender('Pay Pal', 'random.ru')).toBe('PayPal')
    expect(claimedSender('P a y P a l Service', 'random.ru')).toBe('PayPal')
    expect(claimedSender('Pay\u200bPal', 'random.ru')).toBe('PayPal')
    expect(claimedSender('Pay\u200bPal', 'paypal.com')).toBe(null)
  })

  it.each(['Paula Ing', 'Ingrid Meier', "Applebee's", 'Pineapple Team', 'Anna Paypai Schmidt'])('takes %s for nobody’s brand', (name) => {
    expect(claimedSender(name, 'random.ru')).toBe(null)
  })

  it.each(['Node.js Weekly', 'Next.js Team', 'max.mustermann', 'john.doe'])('takes %s for no site', (name) => {
    expect(claimedSender(name, 'random.ru')).toBe(null)
  })

  it('names the brand as the sender spelled it', () => {
    expect(claimedSender('DHL Express', 'dhl-paket.example')).toBe('DHL Express')
    expect(claimedSender('DHL Kundenservice', 'dhl-paket.example')).toBe('DHL')
    expect(claimedSender('DHL Kundenservice', 'dhl.de')).toBe(null)
  })

  it('knows the tax offices, banks and posts of several countries', async () => {
    expect(await hints([], { from: '"Elster®" <3701580670101@ingenieria.usac.edu.gt>' })).toEqual(["This says it’s from Elster, but it was sent from usac.edu.gt."])
    expect.soft(claimedSender('Mein ELSTER', 'random.ru')).toBe('Mein ELSTER')
    expect.soft(claimedSender('Finanzamt', 'random.ru')).toBe('Finanzamt')
    expect.soft(claimedSender('Sparkasse', 'random.ru')).toBe('Sparkasse')
    expect.soft(claimedSender('Volksbanken Raiffeisenbanken', 'random.ru')).toBe('Volksbanken Raiffeisenbanken')
    expect.soft(claimedSender('Deutsche Rentenversicherung', 'random.ru')).toBe('Deutsche Rentenversicherung')
    expect.soft(claimedSender('1&1 Kundenservice', 'random.ru')).toBe('1&1')
    expect.soft(claimedSender('ÖGK', 'random.ru')).toBe('ÖGK')
    expect.soft(claimedSender('Die Post', 'random.ru')).toBe('Die Post')
    expect.soft(claimedSender('TWINT', 'random.ru')).toBe('TWINT')
    expect.soft(claimedSender('HM Revenue & Customs', 'random.ru')).toBe('HM Revenue & Customs')
    expect.soft(claimedSender('GOV.UK', 'random.ru')).toBe('gov.uk')
    expect.soft(claimedSender('Royal Mail', 'random.ru')).toBe('Royal Mail')
    expect.soft(claimedSender('USPS', 'random.ru')).toBe('USPS')
    expect.soft(claimedSender('Wells Fargo Online', 'random.ru')).toBe('Wells Fargo')
  })

  it.each([
    ['Sparkasse', 'sparkasse-koelnbonn.de'],
    ['Volksbank', 'vb-mittelhessen.de'],
    ['Finanzamt', 'finanzamt.bayern.de'],
    ['Finanzamt', 'bmf.gv.at'],
    ['HM Revenue & Customs', 'confirmation.tax.service.gov.uk'],
    ['ELSTER', 'elster.de'],
    ['SBB CFF FFS', 'sbb.ch'],
  ])('takes %s from %s for itself', (name, domain) => {
    expect(claimedSender(name, domain)).toBe(null)
  })

  it('takes a local bank’s prefix only with a place after it', () => {
    expect(claimedSender('Sparkasse', 'sparkasse-login.de')).toBe('Sparkasse')
    expect(claimedSender('Sparkasse', 'spk-sicherheit-online.com')).toBe('Sparkasse')
  })

  it.each(['Anna Elster', 'Chase Miller', 'Post von Anna', 'Barmer Turnverein'])('takes %s for nobody’s brand either', (name) => {
    expect(claimedSender(name, 'random.ru')).toBe(null)
  })
})

describe('a very long sender name', () => {
  it.each([
    ['one long word', 'a'.repeat(200_000)],
    ['dots', 'a.'.repeat(100_000)],
    ['many at signs', 'a@'.repeat(100_000)],
    ['hyphens', '-'.repeat(200_000)],
  ])('is read in time that follows its length: %s', (_name, name) => {
    const start = performance.now()
    claimedSender(name, 'sender.example')
    expect(performance.now() - start).toBeLessThan(1500)
  })

  it('still finds an address in the middle of a long name', () => {
    expect(claimedSender(`${'x '.repeat(5000)}ceo@company.com`, 'sender.example')).toBe('ceo@company.com')
  })
})

describe('lookalike domains', () => {
  const written = new Set(['anna@company.com', 'ben@hu-berlin.de'])

  it('checks popular sites beyond the handwritten brands', async () => {
    expect(await hints([], { from: 'Updates <mail@glthub.com>' })).toEqual(["This was sent from glthub.com, which looks like github.com but isn’t."])
    expect(await hints([], { from: 'Updates <mail@wikipedla.org>' })).toEqual(["This was sent from wikipedla.org, which looks like wikipedia.org but isn’t."])
    expect(await hints([], { from: 'Updates <mail@githbu.com>' })).toEqual(["This was sent from githbu.com, which looks like github.com but isn’t."])
    expect(await hints([], { from: 'Updates <mail@e1ster.de>' })).toEqual(["This was sent from e1ster.de, which looks like elster.de but isn’t."])
  })

  it('checks popular domains embedded in subdomains', async () => {
    expect(await hints([], { from: 'Updates <mail@github.com.account-check.net>' })).toEqual([
      'This was sent from github.com.account-check.net, which belongs to account-check.net, not to github.com.',
    ])
    expect(await hints([], { from: 'Updates <mail@github.com.login.blogspot.com>' })).toEqual([
      'This was sent from github.com.login.blogspot.com, which belongs to login.blogspot.com, not to github.com.',
    ])
  })

  it('does not take a shared host’s tenant for the brand it names', async () => {
    expect(await hints([], { from: '"bob.blogspot.com" <mail@bob.blogspot.com>' })).toEqual([])
    expect(await hints([], { from: 'PayPal <mail@paypal.blogspot.com>' })).toEqual([
      "This says it’s from PayPal, but it was sent from paypal.blogspot.com.",
    ])
    expect(await hints([], { from: 'Updates <mail@github.blogspot.com>' })).toEqual([
      "This was sent from github.blogspot.com, which looks like github.com but isn’t.",
    ])
    expect(await hints([], { from: '"anna@alice.blogspot.com" <anna@bob.blogspot.com>' })).toEqual([
      "This says it’s from anna@alice.blogspot.com, but it was sent from bob.blogspot.com.",
    ])
  })

  it.each(['github.com', 'mail.github.com', 'wikipedia.org', 'mercadolibre.com.ar', 'mercadolivre.com.br'])(
    'does not warn just because %s is close to another popular domain', async (domain) => {
      expect(await hints([], { from: `Updates <mail@${domain}>` })).toEqual([])
    },
  )

  it('does not treat an archived RWS declaration as an exemption', async () => {
    expect(await hints([], { from: '"mercadolibre.com" <mail@mercadopago.com>' })).toEqual(["This says it’s from mercadolibre.com, but it was sent from mercadopago.com."])
    expect(await hints([], { from: '"mercadolibre.com" <mail@mercadopago.com.attacker.net>' })).toEqual([
      "This says it’s from mercadolibre.com, but it was sent from attacker.net.",
    ])
    expect(await hints([], { from: '"mercadolibre.com" <mail@mercadopago.example>' })).toEqual([
      "This says it’s from mercadolibre.com, but it was sent from mercadopago.example.",
    ])
  })

  it('keeps authentication failures on related domains', async () => {
    expect(await hints(google(['dmarc=fail header.from=google.de']), { from: '"google.com" <mail@google.de>' })).toEqual([
      'Your mail provider could not confirm that this came from google.de.',
    ])
  })

  it('does not extend website evidence to an archived CDN', async () => {
    expect(await hints([], { from: 'Stripe <mail@stripecdn.com>' })).toEqual(["This says it’s from Stripe, but it was sent from stripecdn.com."])
    expect(await hints([], { from: 'Stripe <mail@stripecdn.com.attacker.net>' })).toEqual([
      "This says it’s from Stripe, but it was sent from attacker.net.",
    ])
  })

  it('checks a popular lookalike in a forwarded message', async () => {
    const parsed = await simpleParser('From: Friend <friend@example.org>\r\nSubject: Fwd: Account\r\n\r\nFrom: Updates <mail@glthub.com>\r\nSent: Monday, 2 November 2026 10:00\r\nSubject: Account\r\n')
    expect(hintsOf(incoming(parsed), new Set(['friend@example.org']))).toEqual([
      "The message forwarded here was sent from glthub.com, which looks like github.com but isn’t.",
    ])
  })

  it('says so when the domain looks like one the user writes to', async () => {
    expect(await hints([], { from: 'Anna <anna@cornpany.com>' }, { known: written })).toEqual(["This was sent from cornpany.com, which looks like company.com but isn’t."])
    expect(await hints([], { from: 'Anna <anna@company-com.de>' }, { known: written })).toEqual([])
    expect(await hints([], { from: 'Anna <anna@compnay.com>' }, { known: written })).toEqual(["This was sent from compnay.com, which looks like company.com but isn’t."])
  })

  it('says so for the domains phishing imitates most', async () => {
    expect(await hints([], { from: 'Service <service@paypa1.com>' })).toEqual(["This was sent from paypa1.com, which looks like paypal.com but isn’t."])
    expect(await hints([], { from: 'Service <service@xn--pypal-4ve.com>' })).toEqual(["This was sent from pаypal.com (xn--pypal-4ve.com), which looks like paypal.com but isn’t."])
  })

  it('looks like the user’s own domain too', async () => {
    expect(await hints([], { from: 'CEO <ceo@cornpany.com>' }, { own: ['me@company.com'] })).toEqual(["This was sent from cornpany.com, which looks like company.com but isn’t."])
  })

  it('says so when a domain dresses up in a brand’s name', async () => {
    expect(await hints([], { from: 'Service <service@paypal-secure-login.com>' })).toEqual(['This was sent from paypal-secure-login.com, which uses PayPal’s name.'])
    expect(await hints([], { from: 'Service <service@appleid-verify.net>' })).toEqual(['This was sent from appleid-verify.net, which uses Apple’s name.'])
    expect(await hints([], { from: 'Service <service@ups-tracking.info>' })).toEqual(['This was sent from ups-tracking.info, which uses UPS’s name.'])
    expect(await hints([], { from: 'Service <service@spotlfy.com>' })).toEqual(["This was sent from spotlfy.com, which looks like spotify.com but isn’t."])
  })

  it('says so when a famous domain stands in front of another', async () => {
    expect(await hints([], { from: 'Service <service@paypal.com.account-check.net>' })).toEqual([
      "This was sent from paypal.com.account-check.net, which belongs to account-check.net, not to paypal.com.",
    ])
    expect(await hints([], { from: 'Service <service@mail.paypal-com.example.net>' })).toEqual([
      "This was sent from mail.paypal-com.example.net, which belongs to example.net, not to paypal.com.",
    ])
  })

  it('takes a digit for the letter it looks like', async () => {
    expect(await hints([], { from: 'Service <service@amaz0n.com>' })).toEqual(["This was sent from amaz0n.com, which looks like amazon.com but isn’t."])
  })

  it.each(['epost.ch', 'paypal.de', 'paypal-communication.com', 'pineapple-store.com', 'zoominfo.com', 'google-analytics.com', 'live-music.com', 'office.company.com', 'macrumors.com'])(
    'says nothing about %s',
    async (domain) => {
      expect(await hints([], { from: `Service <service@${domain}>` })).toEqual([])
    },
  )

  it('says nothing about the same name elsewhere', async () => {
    expect(await hints([], { from: 'Anna <anna@company.de>' }, { known: written })).toEqual([])
    expect(await hints([], { from: 'Tom <tom@tu-berlin.de>' }, { known: written })).toEqual([])
    expect(await hints([], { from: 'Max <max@mail.de>' })).toEqual([])
  })

  it.each([
    ['paypa1', 'paypal', true],
    ['rnicrosoft', 'microsoft', true],
    ['pyapal', 'paypal', true],
    ['googgle', 'google', true],
    ['pay-pal', 'paypal', true],
    ['tu-berlin', 'hu-berlin', false],
    ['mail', 'gmail', false],
    ['abc', 'acb', false],
  ])('takes %s for %s: %s', (a, b, alike) => {
    expect(looksLike(a, b)).toBe(alike)
  })
})

describe('Reply-To', () => {
  it('says where replies would go only beside another reason', async () => {
    expect(await hints([], { extra: ['Reply-To: anna.schmidt@random.ru'] })).toEqual([])
    expect(await hints([], { from: '"PayPal" <x@random.ru>', extra: ['Reply-To: support@paypal-help.example'] })).toEqual([
      "This says it’s from PayPal, but it was sent from random.ru.",
      'Replies would go to support@paypal-help.example, not to random.ru.',
    ])
  })
})

describe('password-protected attachments', () => {
  async function withFile({ locked, body = 'Hi.', from = 'Anna Schmidt <anna@example.org>', results = ['dkim=pass header.i=@example.org', 'spf=pass smtp.mailfrom=anna@example.org', 'dmarc=pass header.from=example.org'] }) {
    const zip = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.from([20, 0, locked ? 1 : 0, 0]), Buffer.alloc(40)])
    const raw = [
      ...google(results),
      `From: ${from}`,
      'To: me@gmail.com',
      'Subject: Invoice',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="b"',
      '',
      '--b',
      'Content-Type: text/plain',
      '',
      body,
      '--b',
      'Content-Type: application/zip; name="invoice.zip"',
      'Content-Disposition: attachment; filename="invoice.zip"',
      'Content-Transfer-Encoding: base64',
      '',
      zip.toString('base64'),
      '--b--',
    ].join('\r\n')
    return simpleParser(raw)
  }

  it('says a stranger’s protected file went unchecked', async () => {
    expect(hintsOf(incoming(await withFile({ locked: true }), gmail))).toEqual(['“invoice.zip” is password-protected, so your mail provider couldn’t check it for viruses.'])
    expect(hintsOf(incoming(await withFile({ locked: true, body: 'Open it, the password is 1234.' }), gmail))).toEqual([
      '“invoice.zip” is password-protected, so your mail provider couldn’t check it for viruses. The password is in the message.',
    ])
  })

  it('says nothing of open files or protected ones from known people', async () => {
    expect(hintsOf(incoming(await withFile({ locked: false }), gmail))).toEqual([])
    expect(hintsOf(incoming(await withFile({ locked: true }), gmail), new Set(['anna@example.org']))).toEqual([])
    expect(hintsOf(incoming(await withFile({ locked: true }), gmail, ['Anna@example.org']))).toEqual([])
  })

  it('warns of a protected file in mail forged as yours', async () => {
    const forged = await withFile({ locked: true, from: 'Me <me@gmail.com>', results: ['dmarc=fail header.from=gmail.com'] })
    expect(hintsOf(incoming(forged, gmail, ['me@gmail.com']))).toContain('“invoice.zip” is password-protected, so your mail provider couldn’t check it for viruses.')
  })
})

describe('links that say one address and go to another', () => {
  const mail = (html, from = 'Anna Schmidt <anna@example.org>') =>
    simpleParser([`From: ${from}`, 'To: me@gmail.com', 'Subject: Hi', 'Content-Type: text/html; charset=utf-8', '', html].join('\r\n'))

  it('finds them', async () => {
    const parsed = await mail('<p>Log in at <a href="https://paypal-verify.ru/login">https://www.paypal.com/signin</a></p>')
    expect(deceptiveLinks(incoming(parsed))).toEqual([{ href: 'https://paypal-verify.ru/login', says: 'paypal.com', goes: 'paypal-verify.ru' }])
  })

  it.each([
    ['a line break in its scheme', '<a href="ht&#10;tps://evil.example/login">https://www.paypal.com</a>'],
    ['no slashes', '<a href="https:evil.example/login">https://www.paypal.com</a>'],
    ['backslashes', '<a href="https:\\\\evil.example/login">https://www.paypal.com</a>'],
    ['the mail’s base', '<base href="https://evil.example/"><a href="/login">https://www.paypal.com</a>'],
    ['nothing but the mail’s base', '<base href="https://evil.example/login"><a href="">https://www.paypal.com</a>'],
    ['the first base with an address', '<base target="_top"><base href="https://evil.example/"><base href="https://www.paypal.com/"><a href="/login">https://www.paypal.com</a>'],
    ['an SVG link', '<svg width="300" height="40"><a xlink:href="https://evil.example/login" target="_blank"><text y="20">https://www.paypal.com</text></a></svg>'],
  ])('follows a link as a browser does, with %s', async (_, html) => {
    expect(deceptiveLinks(incoming(await mail(html)))).toEqual([{ href: 'https://evil.example/login', says: 'paypal.com', goes: 'evil.example' }])
  })

  it.each(['', '<base href="data:text/html,x">'])('follows a link without a scheme after “%s”', async (base) => {
    expect(deceptiveLinks(incoming(await mail(`${base}<a href="//evil.example/login">https://www.paypal.com</a>`)))).toEqual([{ href: 'http://evil.example/login', says: 'paypal.com', goes: 'evil.example' }])
  })

  it('says nothing of a link that goes nowhere', async () => {
    for (const href of ['/login', '#top', 'https://', 'mailto:anna@example.org']) expect(deceptiveLinks(incoming(await mail(`<a href="${href}">www.paypal.com</a>`)))).toEqual([])
  })

  it('leaves out mail the user sent', async () => {
    const parsed = await mail('<a href="https://lindqvist-partner.test/x">openhoff.eu</a>', 'Me <Me@gmail.com>')
    expect(deceptiveLinks(incoming(parsed, gmail, ['me@gmail.com']))).toEqual([])
  })

  it('checks mail forged as the user’s own', async () => {
    const forged = await simpleParser(
      [...google(['dmarc=fail header.from=gmail.com']), 'From: Me <me@gmail.com>', 'To: me@gmail.com', 'Subject: Hi', 'Content-Type: text/html; charset=utf-8', '', '<a href="https://paypal-verify.ru/login">www.paypal.com</a>'].join('\r\n'),
    )
    expect(deceptiveLinks(incoming(forged, gmail, ['me@gmail.com']))).toEqual([{ href: 'https://paypal-verify.ru/login', says: 'paypal.com', goes: 'paypal-verify.ru' }])
  })

  it('checks mail delivered as the user’s own', async () => {
    const delivered = await simpleParser(
      ['Return-Path: <me@uni-nord.ch>', 'Received: from x by mx.uni-nord.ch', 'From: Me <me@uni-nord.ch>', 'To: me@uni-nord.ch', 'Subject: Hi', 'Content-Type: text/html; charset=utf-8', '', '<a href="https://paypal-verify.ru/login">www.paypal.com</a>'].join('\r\n'),
    )
    expect(deceptiveLinks(incoming(delivered, uni, ['me@uni-nord.ch']))).toHaveLength(1)
  })

  it('leaves out what Gmail kept in Sent', async () => {
    const sent = await simpleParser(
      ['Received: from 253059903138', 'From: Me <me@gmail.com>', 'To: a@lindqvist-partner.test', 'Subject: Hi', 'Content-Type: text/html; charset=utf-8', '', '<a href="https://lindqvist-partner.test/x">openhoff.eu</a>'].join('\r\n'),
    )
    expect(deceptiveLinks(incoming(sent, gmail, ['me@gmail.com']))).toEqual([])
  })

  it('looks through Safe Links and Google’s redirect', async () => {
    const wrapped = `https://eur01.safelinks.protection.outlook.com/?url=${encodeURIComponent('https://www.sparkasse.de/')}&data=x`
    expect(deceptiveLinks(incoming(await mail(`<a href="${wrapped}">www.sparkasse.de</a>`)))).toEqual([])
    const elsewhere = `https://eur01.safelinks.protection.outlook.com/?url=${encodeURIComponent('https://evil.example.net/')}&data=x`
    expect(deceptiveLinks(incoming(await mail(`<a href="${elsewhere}">www.sparkasse.de</a>`)))).toEqual([{ href: new URL(elsewhere).href, says: 'sparkasse.de', goes: 'example.net' }])
  })

  it('looks through a click tracker that shows where it goes', async () => {
    const tracked = 'https://tracking.inflection.io/38af/redirect?redirect=https://paypal-verify.ru/login'
    expect(deceptiveLinks(incoming(await mail(`<a href="${tracked}">www.paypal.com</a>`)))).toEqual([{ href: tracked, says: 'paypal.com', goes: 'paypal-verify.ru' }])
  })

  describe('and the sender’s own domain', () => {
    const tracked = '<a href="http://link.crm.example.com/ls/click?upn=u001.abc">buwei.de</a>'
    const delivered = (from, results, html = tracked) =>
      simpleParser([...google(results), `From: ${from}`, 'To: me@gmail.com', 'Subject: Hi', 'Content-Type: text/html; charset=utf-8', '', html].join('\r\n'))

    it('leaves out a confirmed sender’s own click tracking', async () => {
      const parsed = await delivered('Shop <mail@crm.example.com>', ['dmarc=pass header.from=crm.example.com'])
      expect(deceptiveLinks(incoming(parsed, gmail))).toEqual([])
      const evalanche = await delivered('Career Services <careerservices@news.example.ch>', ['dmarc=pass header.from=news.example.ch'], '<a href="https://newsletter.example.ch/goto.php?l=uyk7y6.13m5idr,u=b56e,n=af08t">https://www.survey.example.com/c/abc</a>')
      expect(deceptiveLinks(incoming(evalanche, gmail))).toEqual([])
    })

    it('leaves out a confirmed sender naming itself', async () => {
      const parsed = await delivered('Shop <mail@crm.example.com>', ['dmarc=pass header.from=crm.example.com'], '<a href="https://click.esp.example.net/x">www.example.com</a>')
      expect(deceptiveLinks(incoming(parsed, gmail))).toEqual([])
    })

    it('warns when nothing confirms the sender', async () => {
      const parsed = await delivered('Shop <mail@crm.example.com>', ['dmarc=fail header.from=crm.example.com'])
      expect(deceptiveLinks(incoming(parsed, gmail))).toHaveLength(1)
      const forged = await mail('<a href="https://paypal-verify.ru/login">www.paypal.com</a>', 'PayPal <service@paypal.com>')
      expect(deceptiveLinks(incoming(forged, uni))).toHaveLength(1)
    })

    it('warns when anyone can send from the domain', async () => {
      const parsed = await delivered('PayPal <service.paypal@gmail.com>', ['dmarc=pass header.from=gmail.com'], '<a href="https://gmail.com/x">paypal.com</a>')
      expect(deceptiveLinks(incoming(parsed, gmail))).toHaveLength(1)
      const named = await delivered('Google <security.google@gmail.com>', ['dmarc=pass header.from=gmail.com'], '<a href="https://evil.example.net/">gmail.com</a>')
      expect(deceptiveLinks(incoming(named, gmail))).toHaveLength(1)
    })

    it('warns of a page on the sender’s own site', async () => {
      const shared = await delivered('Mallory (via Google Drive) <drive-shares-dm-noreply@google.com>', ['dmarc=pass header.from=google.com'], '<a href="https://docs.google.com/document/d/abc/edit">www.paypal.com</a>')
      expect(deceptiveLinks(incoming(shared, gmail))).toHaveLength(1)
    })
  })

  it.each(['https://evil.substack.com/p/login?r=https://paypal.com', 'https://evil.ck.page/login', 'https://us1.campaign-archive.com/?u=1', 'https://mcusercontent.com/1/files/login.html'])(
    'warns of a page anyone can publish on a newsletter platform: %s',
    async (href) => {
      expect(deceptiveLinks(incoming(await mail(`<a href="${href}">www.paypal.com</a>`)))).toHaveLength(1)
    },
  )

  it.each([
    ['text that is no address', '<a href="https://www.dojoshubukan.com/de/ELSTER-Zahlungsportal/info.php">Zum ELSTER-Zahlungsportal</a>'],
    ['the same site', '<a href="https://mail.example.org/x">www.example.org</a>'],
    ['a newsletter’s click counter', '<a href="https://example.us1.list-manage.com/track/click?u=1">www.partner.com</a>'],
    ['Substack’s click counter', '<a href="https://email.mg2.substack.com/c/eJw">www.partner.com</a>'],
    ['Substack’s redirect', '<a href="https://substack.com/redirect/2/eyJl">www.partner.com</a>'],
    ['DigitalOcean’s click counter', '<a href="https://tracking.inflection.io/38af/redirect?redirect=https://nginx.org/en/download.html">nginx.org/en/download.html</a>'],
    ['a file name', '<a href="https://files.example.net/1">invoice.pdf</a>'],
    ['a file name that is a top-level domain', '<a href="https://github.com/x/y/blob/main/README.md">README.md</a>'],
    ['a zip it downloads', '<a href="https://files.example.net/d/Report.zip">report.zip</a>'],
    ['words before a site', '<a href="https://pages.trip.com/service-guideline/privacy-policy-de-ch.html">Datenschutzerklärung von Trip.com</a>'],
  ])('says nothing of %s', async (_, html) => {
    expect(deceptiveLinks(incoming(await mail(html)))).toEqual([])
  })
})

describe('a link whose text hides what it says', () => {
  const from = { value: [{ address: 'news@sender.example' }] }
  const flagged = (text) => deceptiveLinks(incoming({ html: `<p><a href="https://evil.example/login">${text}</a></p>`, from })).length

  it('is flagged plain (control)', () => expect(flagged('www.paypal.com')).toBe(1))

  it.each([
    ['a zero-width space after', 'www.paypal.com​'],
    ['a zero-width space inside', 'www.pay​pal.com'],
    ['a word joiner', 'www.paypal.com⁠'],
    ['a soft hyphen', 'www.pay­pal.com'],
    ['a combining grapheme joiner', 'www.pay͏pal.com'],
    ['a trailing dot', 'www.paypal.com.'],
    ['space and line breaks around it', '\n  www.paypal.com \n'],
    ['text nobody sees', 'www.paypal.com<span style="display:none">x</span>'],
    ['text in a hidden element', 'www.paypal.com<span hidden>x</span>'],
    ['text no bigger than a pixel', 'www.paypal.com<span style="font-size:0">x</span>'],
  ])('is flagged with %s', (_name, text) => expect(flagged(text)).toBe(1))

  it('says nothing of a link whose visible text is not an address', () => expect(flagged('Read more<span style="display:none">www.paypal.com</span>')).toBe(0))
})

describe('a link wrapped thousands of times', () => {
  it('is judged, not a reason the message cannot be read', () => {
    let href = 'https://evil.example/x'
    for (let i = 0; i < 12_000; i++) href = `https://a.safelinks.protection.outlook.com/?url=${href}`
    const html = `<a href="${href}">www.paypal.com</a>`
    const found = deceptiveLinks(incoming({ html, from: { value: [{ address: 'news@sender.example' }] } }))
    expect(found).toHaveLength(1)
  })

  it('still sees through the wrappers people really meet', () => {
    const wrapped = `https://eur01.safelinks.protection.outlook.com/?url=${encodeURIComponent('https://evil.example/x')}&data=1`
    const found = deceptiveLinks(incoming({ html: `<a href="${wrapped}">www.paypal.com</a>`, from: { value: [{ address: 'news@sender.example' }] } }))
    expect(found.map((f) => f.goes)).toEqual(['evil.example'])
  })
})

describe('forwarded messages', () => {
  const family = new Set(['marlene@web.de'])
  const forward = (lines, { subject = 'Fwd: Ihre Erstattung 2025 – Betrag freigegeben', html = false } = {}) =>
    simpleParser(['From: Marlene Weller <marlene@web.de>', 'To: me@gmail.com', `Subject: ${subject}`, `Content-Type: text/${html ? 'html' : 'plain'}; charset=utf-8`, '', ...lines].join('\r\n'))

  it('says what a forwarded message claims', async () => {
    const parsed = await forward(
      [
        '<p>Gesendet mit der WEB.DE Mail App</p><p>Am 24.10.26 um 10:25 schrieb Elster®</p><blockquote>',
        'Von: &quot;Elster®&quot; &lt;3701580670101@ingenieria.usac.edu.gt&gt;<br>Datum: 24. Oktober 2026<br>An: undisclosed-recipients:;<br>Cc:<br>',
        'Betreff: Ihre Erstattung 2025 – Betrag freigegeben<br><br>Ihr Steuerbescheid 2025</blockquote>',
      ],
      { html: true },
    )
    expect(hintsOf(incoming(parsed, gmail), family)).toEqual(["The message forwarded here says it’s from Elster, but it was sent from usac.edu.gt."])
  })

  it('reads the header blocks other mail apps write', async () => {
    const gmailStyle = await forward(['FYI', '', '---------- Forwarded message ---------', 'From: PayPal Service <service@paypa1.com>', 'Date: Fri, 23 Oct 2026', 'Subject: Your account', 'To: <marlene@web.de>'], {
      subject: 'Seltsame Mail',
    })
    expect(hintsOf(incoming(gmailStyle, gmail), family)).toEqual(["The message forwarded here says it’s from PayPal, but it was sent from paypa1.com."])
    const outlook = await forward(['> Von: Sparkasse [mailto:info@spk-sicherheit.example]', '> Gesendet: Freitag, 23. Oktober 2026', '> An: Marlene', '> Betreff: pushTAN'], { subject: 'WG: pushTAN' })
    expect(hintsOf(incoming(outlook, gmail), family)).toEqual(["The message forwarded here says it’s from Sparkasse, but it was sent from spk-sicherheit.example."])
  })

  it('reads the sender of a message attached whole', async () => {
    const parsed = await simpleParser(
      [
        'From: Marlene Weller <marlene@web.de>',
        'To: me@gmail.com',
        'Subject: Ist das echt?',
        'MIME-Version: 1.0',
        'Content-Type: multipart/mixed; boundary="b"',
        '',
        '--b',
        'Content-Type: text/plain',
        '',
        'Ist das echt?',
        '--b',
        'Content-Type: message/rfc822',
        '',
        'From: =?utf-8?Q?Elster=C2=AE?= <x@usac.edu.gt>',
        'Subject: Erstattung',
        '',
        'Hallo',
        '--b--',
      ].join('\r\n'),
    )
    expect(hintsOf(incoming(parsed, gmail), family)).toEqual(["The message attached here says it’s from Elster, but it was sent from usac.edu.gt."])
  })

  it('says nothing of forwarded mail from its own brand', async () => {
    const real = await forward(['---------- Forwarded message ---------', 'From: PayPal <service@paypal.de>', 'Subject: Receipt'])
    expect(hintsOf(incoming(real, gmail), family)).toEqual([])
    const friend = await forward(['---------- Forwarded message ---------', 'From: "ceo@company.com" <boss.private@gmail.com>', 'Subject: Hi'])
    expect(hintsOf(incoming(friend, gmail), new Set([...family, 'boss.private@gmail.com']))).toEqual([])
    const told = await forward(['Von: PayPal <service@random.ru>', 'Betreff: so sieht es aus'], { subject: 'Wie man Phishing erkennt' })
    expect(hintsOf(incoming(told, gmail), family)).toEqual([])
  })
})

describe('in German', () => {
  afterEach(() => void setLanguage('en'))

  it('says why in German', async () => {
    setLanguage('de')
    expect(await hints([], { from: '"PayPal" <x@random.ru>', extra: ['Reply-To: support@paypal-help.example'] })).toEqual([
      'Diese Nachricht gibt sich als PayPal aus, wurde aber von random.ru gesendet.',
      'Antworten gingen an support@paypal-help.example, nicht an random.ru.',
    ])
    const names = new Map([['anna@example.org', 'Anna Schmidt'], ['anna@example.net', 'Anna Schmidt']])
    expect(spamHintsOf(incoming(await message([], { from: 'Anna Schmidt <office7@gmail.com>' }), gmail), names)).toEqual([
      'Du schreibst Anna Schmidt an anna@example.org und anna@example.net, nicht an office7@gmail.com.',
    ])
  })
})

describe('the user’s own address as the sender’s name', () => {
  const own = { own: ['mila.test42@gmail.com'] }
  const said = 'This uses your address as its name, but wasn’t sent by you.'

  it('says so', async () => {
    expect(await hints([], { from: 'mila.test42 <qx@random.ru>' }, own)).toEqual([said])
    expect(await hints([], { from: '"mila.test42@gmail.com" <qx@random.ru>' }, own)).toEqual(["This says it’s from mila.test42@gmail.com, but it was sent from random.ru."])
    expect(await hints([], { from: '"3 x 𝗥𝗲: mila.test42" <qx@random.ru>' }, own)).toEqual([said])
  })

  it('says nothing of other names', async () => {
    expect(await hints([], { from: 'mila.test42 via Dropbox <no-reply@dropbox.com>' }, own)).toEqual([])
    expect(await hints([], { from: 'Fynn <qx@random.ru>' }, own)).toEqual([])
  })
})

describe('links to file storage anyone can use', () => {
  const mail = (html, from = 'Shop <qx@random.ru>') =>
    simpleParser([`From: ${from}`, 'To: me@gmail.com', 'Subject: Hi', 'Content-Type: text/html; charset=utf-8', '', html].join('\r\n'))
  const said = (host) => `Its links open a page anyone can put up on ${host}.`

  it('says so', async () => {
    expect(hintsOf(incoming(await mail('<a href="https://storage.googleapis.com/bucket/renew.html#x">Renew</a>'), gmail))).toEqual([said('storage.googleapis.com')])
    expect(hintsOf(incoming(await mail('<a href="https://pub-1a2b.r2.dev/x.html">Renew</a>'), gmail))).toEqual([said('r2.dev')])
    const wrapped = `https://nam01.safelinks.protection.outlook.com/?url=${encodeURIComponent('https://x.blob.core.windows.net/a/b.html')}`
    expect(hintsOf(incoming(await mail(`<a href="${wrapped}">Renew</a>`), gmail))).toEqual([said('blob.core.windows.net')])
  })

  it('says nothing of other links or of someone the user writes to', async () => {
    expect(hintsOf(incoming(await mail('<a href="https://docs.google.com/document/d/1">Notes</a>'), gmail))).toEqual([])
    expect(hintsOf(incoming(await mail('<a href="https://storage.googleapis.com/b/x.pdf">Slides</a>'), gmail), new Set(['qx@random.ru']))).toEqual([])
  })
})

describe('mail in Spam', () => {
  const names = new Map([['anna@example.org', 'Anna Schmidt'], ['ben@example.org', 'Ben']])
  const spam = async (headers, options = {}) => spamHintsOf(incoming(await message(headers, options), gmail), names)

  it('names the address the user writes to someone with the same name at', async () => {
    expect(await spam([], { from: 'Anna Schmidt <office7@gmail.com>' })).toEqual(['You write to Anna Schmidt at anna@example.org, not at office7@gmail.com.'])
  })

  it('says nothing of a one-word name, a name sent through a service or the address the user writes to', async () => {
    expect(await spam([], { from: 'Ben <office7@gmail.com>' })).toEqual([])
    expect(await spam([], { from: 'Anna Schmidt via Docs <comments@docs.example>' })).toEqual([])
    expect(await spam([], { from: 'Anna Schmidt <anna@example.org>' })).toEqual([])
  })

  it('says when nothing confirms the sender', async () => {
    const unsigned = google(['dkim=permerror header.i=@random.ru', 'spf=pass (google.com: domain of b@other.com) smtp.mailfrom=b@other.com'])
    expect(await spam(unsigned, { from: 'Shop <x@random.ru>' })).toEqual(['Nothing confirms that this came from random.ru.'])
    expect(await spam(google(['dkim=pass header.i=@mail.random.ru']), { from: 'Shop <x@random.ru>' })).toEqual([])
    expect(await spam(google(['dmarc=fail header.from=random.ru']), { from: 'Shop <x@random.ru>' })).toEqual([])
  })
})

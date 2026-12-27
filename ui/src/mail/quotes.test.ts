import { describe, expect, it } from 'vitest'
import { partsOf, repeats, splitQuote } from './quotes'
import type { Message } from '../../../server/api/mail.ts'
import { splitTextQuote, type Split } from '../../../server/mail/quoting.ts'

const textIn = (html: string) => new DOMParser().parseFromString(html, 'text/html').body.textContent!.replace(/\s+/g, ' ').trim()
const shown = (split: Split | null) => split && textIn(split.own)

describe('splitQuote', () => {
  it('hides Gmail’s quote with its attribution', () => {
    const html = `<div dir="ltr">Sounds good, see you then.</div><br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">On Tue, 20 Oct 2026 at 10:00, Anna &lt;anna@example.org&gt; wrote:<br></div><blockquote class="gmail_quote">Lunch on Friday?</blockquote></div>`
    expect(shown(splitQuote(html))).toBe('Sounds good, see you then.')
  })

  it('hides Apple Mail’s and Dispatch’s cited blockquote, with the line above it', () => {
    expect(shown(splitQuote(`<p>Thanks!</p><p>On 20 Oct 2026, at 10:00, Anna wrote:</p><blockquote type="cite"><p>Here it is.</p></blockquote>`))).toBe('Thanks!')
    expect(shown(splitQuote(`<div>Yes.<br><div><br><blockquote type="cite"><div>On 20 Oct, Anna wrote:</div><div>Coming?</div></blockquote></div></div>`))).toBe('Yes.')
  })

  it('hides iPhone Mail’s quote, whose attribution is a cited blockquote of its own beside the quoted message', () => {
    const html = `<div dir="ltr">Hast du das gesehen?</div><div dir="ltr"><br><blockquote type="cite">On 6. Jan 2026, at 14:55, niklas@example.org wrote:<br><br></blockquote></div><blockquote type="cite"><div dir="ltr">Hier der Link.</div></blockquote>`
    expect(shown(splitQuote(html))).toBe('Hast du das gesehen?')
  })

  it('hides Outlook’s header and everything after it', () => {
    const html = `<div>Approved.</div><div id="appendonsend"></div><hr style="display:inline-block;width:98%"><div id="divRplyFwdMsg"><b>From:</b> Anna<br><b>Subject:</b> Budget</div><div>The budget is attached.</div>`
    expect(shown(splitQuote(html))).toBe('Approved.')
  })

  it('hides an Outlook reply with an unmarked German header', () => {
    const html = `<div class="WordSection1"><p>Vielen Dank für die Rückmeldung.</p><p>Freundliche Grüsse</p><div style="border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0cm 0cm 0cm"><p><b><span lang="DE">Von:</span></b><span lang="DE"> Anna &lt;anna@example.org&gt;<br><b>Gesendet:</b> Montag, 26. Oktober 2026 14:11<br><b>An:</b> Team<br><b>Betreff:</b> Re: Wohnung</span></p></div><p>Danke für die Bearbeitung.</p><p>On Mon, Team wrote:</p><blockquote style="border-left:solid #CCC 1.0pt">The original message.</blockquote></div>`
    expect(shown(splitQuote(html))).toBe('Vielen Dank für die Rückmeldung.Freundliche Grüsse')
    const japanese = html.replace('Von:', '差出人:').replace('Gesendet:', '送信日時:').replace('An:', '宛先:').replace('Betreff:', '件名:')
    expect(shown(splitQuote(japanese))).toBe('Vielen Dank für die Rückmeldung.Freundliche Grüsse')
    expect(splitQuote(html, 'WG: Wohnung')).toBeNull()
    expect(splitQuote(html.replace('<p>Vielen Dank für die Rückmeldung.</p><p>Freundliche Grüsse</p>', ''))).toBeNull()
  })

  it('hides an Outlook reply with a longer header', () => {
    const html = `<div class="WordSection1"><p>Viele Grüße</p><div><div style="border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0cm 0cm 0cm"><p><b><span>Von:</span></b><span> Weber, Clara <br><b>Gesendet:</b> Mittwoch, 7. Oktober 2026 11:44<br><b>An:</b> Ben Okafor &lt;ben@example.org&gt;<br><b>Cc:</b> Haas-Lindner, Ida &lt;ida@example.org&gt;<br><b>Betreff:</b> AW: Rechnung</span></p></div></div><p>Hallo zusammen,</p></div>`
    expect(shown(splitQuote(html))).toBe('Viele Grüße')
    const more = html.replace('<b>Betreff:</b>', '<b>Bcc:</b> Ben &lt;ben@example.org&gt;<br><b>Wichtigkeit:</b> Hoch<br><b>Anlagen:</b> Rechnung.pdf<br><b>Betreff:</b>')
    expect(shown(splitQuote(more))).toBe('Viele Grüße')
  })

  it('keeps a quote that the message goes on after', () => {
    const html = `<table><tr><td>Du hast eine neue Nachricht</td></tr><tr><td><p>Guten Tag,<br>leider nicht.<br>M. Weber</p><div style="border-top:solid #E1E1E1 1.0pt"><p><b>Von:</b> anfrage@example.org &lt;anfrage@example.org&gt;<br><b>Gesendet:</b> Dienstag, 1. Dezember 2026 12:23<br><b>An:</b> weber@example.org<br><b>Betreff:</b> Anfrage</p></div><p>Ich würde mich gern bewerben.</p></td></tr><tr><td>Nachrichtenverlauf anzeigen</td></tr></table>`
    expect(splitQuote(html)).toBeNull()
  })

  it('hides a quote that begins with a bare header', () => {
    const iphone = `<div>Danke, ist angekommen.</div><div id="mail-editor-reference-message-container"><div class="ms-outlook-mobile-reference-message"><meta name="Generator" content="Microsoft Word 15"><div style="BORDER-TOP: #b5c4df 1pt solid; PADDING-TOP: 3pt"><span style="font-weight:bold">From: </span>Weber, Clara &lt;clara@example.org&gt;<br><span style="font-weight:bold">Date: </span>Wednesday, 28. January 2026 at 11:41<br><span style="font-weight:bold">To: </span>Ben Okafor &lt;ben@example.org&gt;<br><span style="font-weight:bold">Subject: </span>AW: Liste</div><p>Die Liste.</p></div></div>`
    expect(shown(splitQuote(iphone))).toBe('Danke, ist angekommen.')
    const unruled = `<p>Viele Grüße<br> Ida</p><p><b><span>Von:</span></b><span> Tom Berger &lt;tom@example.org&gt;\n <br><b>Gesendet:</b> Mittwoch, 5. November 2025 17:05<br><b>An:</b> Ben Okafor &lt;ben@example.org&gt;<br><b>Cc:</b> Weber,\n Clara &lt;clara@example.org&gt;<br><b>Betreff:</b> Re: Termin</span></p><p>Hi all, der Termin.</p>`
    expect(shown(splitQuote(unruled))).toBe('Viele Grüße Ida')
    const webde = `<div>Beste Grüße<br> Ben</div><div id="sub-body-container" style="border-left: 2px solid rgb(195, 217, 229);"><div style="margin: 0px 0px 10px;"><div><strong>Gesendet: </strong>Mittwoch, 18. Februar 2026 um 17:01</div><div><strong>Von: </strong>"Weber, Clara" &lt;clara@example.org&gt;</div><div><strong>An: </strong>Ben Okafor &lt;ben@example.org&gt;</div><div><strong>Betreff: </strong>AW: Liste</div></div><div>Die Liste.</div></div>`
    expect(shown(splitQuote(webde))).toBe('Beste Grüße Ben')
  })

  it('hides a quote whose bare header is laid out in table rows', () => {
    const html = `<div>Passt, danke.</div><div><table><tr><td><b>From:</b> Weber, Clara &lt;clara@example.org&gt;</td></tr><tr><td><b>Sent:</b> Wednesday, 28 January 2026 11:41</td></tr><tr><td><b>To:</b> Ben Okafor &lt;ben@example.org&gt;</td></tr><tr><td><b>Subject:</b> Liste</td></tr></table><p>Die Liste.</p></div>`
    expect(shown(splitQuote(html))).toBe('Passt, danke.')
  })

  it('hides the quote of an Outlook plain-text reply', () => {
    const html = `<div class="WordSection1"><p class="MsoPlainText">Freundliche Grüsse</p><p class="MsoPlainText"><o:p>&nbsp;</o:p></p><p class="MsoPlainText"><span>-----Ursprüngliche Nachricht-----<br>\nVon: Ben Okafor &lt;ben@example.org&gt; <br>\nGesendet: Freitag, 6. November 2026 14:09<br>\nAn: Buchhaltung &lt;buchhaltung@example.org&gt;<br>\nBetreff: Abrechnung Fragen</span></p><p class="MsoPlainText">Guten Tag,</p></div>`
    expect(shown(splitQuote(html))).toBe('Freundliche Grüsse')
    expect(shown(splitQuote(html.replace('-----Ursprüngliche Nachricht-----', '-----Original Message-----')))).toBe('Freundliche Grüsse')
  })

  it('hides QQ Mail’s quote under an Original line', () => {
    const html = `<div>你好，请发下你的订单号</div><div id="QQMailSignature"><hr>发自我的iPhone</div><div id="original-content"><br><br><div class="xm_mail_oringinal_describe"><div>------------------ Original ------------------</div><div><div><b>From:</b> Ben Okafor &lt;ben@example.org&gt;</div><div><b>Date:</b> Sun,Nov 15,2026 6:03 PM</div><div><b>To:</b> trip &lt;trip@example.com&gt;</div><div><b>Subject:</b> Re: Passport</div></div></div><br>Hi,<br>here it is.</div>`
    expect(shown(splitQuote(html))).toBe('你好，请发下你的订单号发自我的iPhone')
    expect(shown(splitQuote(html.replace(' Original ', ' 原始邮件 ')))).toBe('你好，请发下你的订单号发自我的iPhone')
  })

  it('hides QQ Mail’s quote under its 原始邮件 label', () => {
    const html = `<div>我刚刚加你了</div><article><div style="display:flex"><div>原始邮件</div><hr></div><table><tbody><tr><td><div><span>发件人：</span><span>Ben Okafor</span> <span>&lt;ben@example.org&gt;</span></div><div><span>发件时间：</span><span>2026年11月15日 18:41</span></div><div><span>收件人：</span><span>trip</span></div><div><span>主题：</span><span>Re: 通知</span></div></td></tr></tbody></table><div>Hi, here it is.</div></article>`
    expect(shown(splitQuote(html))).toBe('我刚刚加你了')
  })

  describe('hides the quotes plain text has, written as HTML with no marker', () => {
    const escaped = (line: string) => line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const paragraphs = (text: string) => text.split('\n\n').map((block) => `<p>${block.split('\n').map(escaped).join('<br>\n')}</p>`).join('\n')
    const broken = (text: string) => `<div>${text.split('\n').map(escaped).join('<br>\n')}</div>`
    const header = 'Von: Ben <ben@x.org>\nGesendet: Freitag, 6. November 2026 14:09\nAn: Team <team@x.org>\nBetreff: Fragen\n\nGuten Tag,'
    it.each([
      ['an Original Message line above a header', `Danke.\n\n-----Ursprüngliche Nachricht-----\n${header}`],
      ['a rule above a header', `Danke.\n\n________________________________\n${header}`],
      ['a header whose labels are not set apart', `Danke.\n\n${header}`],
      ['From above Sent', 'Danke.\n\nVon: Ben\nGesendet: Freitag, 6. November 2026 14:09\n\nGuten Tag,'],
      ['an attribution above lines marked >', 'Danke.\n\nAm Fr., 6. Nov. 2026 um 14:09 schrieb Ben <ben@x.org>:\n> Guten Tag,\n> eine Frage.'],
      ['an attribution above unmarked lines', 'Danke.\n\nOn Fri, 6 Nov 2026 at 14:09, Ben <ben@x.org> wrote:\nHello,\na question.'],
      ['lines marked > at the end', 'Danke.\n\n> Guten Tag,\n> eine Frage.'],
    ])('%s', (_, text) => {
      expect(splitTextQuote(text)?.own).toBe('Danke.')
      expect(shown(splitQuote(paragraphs(text)))).toBe('Danke.')
      expect(shown(splitQuote(broken(text)))).toBe('Danke.')
    })

    it('keeps release notes that name people by handle', () => {
      const text = 'RuboCop v1.92.2\nBug fixes\n#16147: Fix a false negative for Lint/X. (@koic)\n#16104: Fix a false negative for Style/Y when a symbol such as :@type has no bareword. (@a-lavis)\n#16146: Fix a false positive for Lint/Z. (@koic)\n#16176: Fix an error for Style/W. (@bbatsov)'
      expect(splitTextQuote(text)).toBeNull()
      expect(splitQuote(broken(text))).toBeNull()
    })

    it('keeps one answered between lines marked >, as plain text does', () => {
      const text = 'Am Fr. schrieb Ben <ben@x.org>:\n> Kommst du?\nJa.\n> Wann?\nUm 8.'
      expect(splitTextQuote(text)).toBeNull()
      expect(splitQuote(broken(text))).toBeNull()
    })
  })

  it('keeps a reply written between or below the quote’s lines', () => {
    expect(splitQuote(`<p>On Tue, Anna wrote:</p><blockquote type="cite">Lunch?</blockquote><p>Yes!</p><blockquote type="cite">Where?</blockquote>`)).toBeNull()
    expect(splitQuote(`<blockquote type="cite">Lunch?</blockquote><p>Yes, at noon.</p>`)).toBeNull()
  })

  it('keeps a message that is all quote', () => {
    expect(splitQuote(`<div class="gmail_quote">On Tue, Anna wrote:<blockquote>Hi</blockquote></div>`)).toBeNull()
    expect(splitQuote(`<p>FYI</p><div class="gmail_quote"><div class="gmail_attr">---------- Forwarded message ---------<br>From: Anna</div>Hi</div>`)).toBeNull()
    expect(splitQuote(`<div>FYI</div><hr><div id="divRplyFwdMsg"><b>From:</b> Anna</div><div>Hi</div>`, 'FW: Budget')).toBeNull()
  })

  it('hides the quote of a reply that says nothing but its attachments', () => {
    const reply = `<div dir="ltr"><br></div><br><div class="gmail_quote"><div class="gmail_attr">Anna &lt;anna@example.org&gt; 於 2026年11月24日週二 上午10:15寫道：<br></div><blockquote class="gmail_quote">Hello</blockquote></div>`
    expect(splitQuote(reply, 'Re: Hi', true)!.own).not.toContain('Hello')
    expect(splitTextQuote('On Tue, Anna wrote:\n> Hello', 'Re: Hi', true)?.own).toBe('')
  })

  it('leaves mail without a quote alone', () => {
    expect(splitQuote('<p>Hello <b>there</b></p>')).toBeNull()
    expect(splitQuote('<p>Details:</p><div style="border-top:1px solid"><b>From:</b> Anna<br><b>Subject:</b> Budget</div><p>More details.</p>')).toBeNull()
    expect(splitQuote('<p>Details:</p><div style="border-top:1px solid"><b>One:</b> A <b>Two:</b> B <b>Three:</b> C <b>Four:</b> D</div><p>More details.</p>')).toBeNull()
  })
})

describe('splitting a message', () => {
  const message = (text: string) => ({ text, subject: 'Re: Hi', attachments: [] as Message['attachments'] }) as Message

  it('keeps the quote in the mail’s own elements and styles', () => {
    const { own, quote } = splitQuote(`<style>.x { color: red }</style><div class="x"><p>Yes.</p><blockquote type="cite">Lunch?</blockquote></div>`)!
    expect(textIn(own)).toBe('Yes.')
    const doc = new DOMParser().parseFromString(quote, 'text/html')
    expect(doc.querySelector('.x')!.textContent).toBe('Lunch?')
    expect(doc.querySelector('style')!.textContent).toContain('color: red')
  })

  it('keeps all of plain text', () => {
    expect(partsOf(message('Yes.\n\nOn Tue, Anna wrote:\n> Lunch?'), null, false)).toEqual({ own: 'Yes.', folded: 'On Tue, Anna wrote:\n> Lunch?' })
  })

  it('folds all of a repeated message', () => {
    expect(partsOf(message('Yes.'), null, true)).toEqual({ own: null, folded: 'Yes.' })
  })
})

describe('splitTextQuote', () => {
  it('hides the quoted lines at the end with their attribution, wrapped or not', () => {
    expect(splitTextQuote('Sounds good.\n\nOn Tue, 20 Oct 2026 at 10:00, Anna <anna@example.org>\nwrote:\n\n> Lunch on Friday?\n> At noon.\n')?.own).toBe('Sounds good.')
    expect(splitTextQuote('Yes.\n\nAnna schrieb am 20.10.2026:\n> Kommst du?')?.own).toBe('Yes.')
  })

  it('hides Outlook’s original message', () => {
    expect(splitTextQuote('Approved.\n\n-----Original Message-----\nFrom: Anna\nThe budget.')?.own).toBe('Approved.')
    expect(splitTextQuote('Approved.\n\n________________________________\nFrom: Anna\nSent: Monday\nSubject: Budget\n\nThe budget.')?.own).toBe('Approved.')
    expect(splitTextQuote('Genehmigt.\n\n________________________________\nVon: Anna\nGesendet: Montag\n\nDas Budget.')?.own).toBe('Genehmigt.')
    expect(splitTextQuote('Sincerely\n__________\nAnna\nFrom: the team')).toBeNull()
    expect(splitTextQuote('好的\n\n------------------ Original ------------------\nFrom: Anna <anna@example.org>\nDate: Sun,Nov 15,2026 6:03 PM\nTo: Ben <ben@example.org>\nSubject: Hi\n\nHi')?.own).toBe('好的')
  })

  it('keeps replies, forwards and mail without quotes', () => {
    expect(splitTextQuote('> Lunch?\nYes.\n> Where?\nThe usual.')).toBeNull()
    expect(splitTextQuote('> Lunch?\nYes.\n\n> Where?')).toBeNull()
    expect(splitTextQuote('> Lunch?')).toBeNull()
    expect(splitTextQuote('FYI\n\n> Hi', 'Fwd: Hi')).toBeNull()
    expect(splitTextQuote('Just a note.')).toBeNull()
  })
})

describe('repeats', () => {
  const message = (text: string, address = 'lena@example.org') => ({ text, from: { name: '', address } }) as Message

  it('finds a message its sender sent again with the same text', () => {
    expect(repeats(message('Liebe Freunde,\n\nbis bald.'), [undefined, message('Liebe Freunde,\r\n\r\n  bis bald. ', 'Lena@Example.org')])).toBe(true)
    expect(repeats(message('Liebe Freunde, bis bald.'), [message('Liebe Freunde, bis morgen.')])).toBe(false)
    expect(repeats(message('Thanks!'), [message('Thanks!', 'tom@example.org')])).toBe(false)
    expect(repeats(message(' '), [message('')])).toBe(false)
  })
})

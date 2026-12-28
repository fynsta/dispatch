import { describe, expect, it } from 'vitest'
import { sieveScript } from './sieveScript.ts'

describe('sieveScript', () => {
  const options = { extensions: ['fileinto', 'imap4flags', 'body', 'vacation', 'include'], paths: { archive: 'Archive', trash: 'Trash' } }

  it('keeps what it was made from in a line it reads back', () => {
    const state = { rules: [{ id: 'r1', when: { from: 'a@b.c' }, then: { archive: true } }], autoReply: null, include: null }
    const text = sieveScript(state, options)
    expect(JSON.parse(text.match(/^# dispatch: (.*)$/m)[1])).toEqual(state)
  })

  it('turns filters into tests and actions', () => {
    const rules = [
      { id: 'r1', when: { from: 'news@', to: 'team', attachment: true }, then: { folder: 'Work/Projects', read: true, star: true } },
      { id: 'r2', when: { subject: 'Invoice', words: 'paid' }, then: { read: true } },
      { id: 'r3', when: { from: 'spam' }, then: { trash: true } },
      { id: 'r4', when: { words: 'paid "in March"' }, then: { star: true } },
    ]
    const text = sieveScript({ rules }, options)
    expect(text).toContain('if allof (anyof (header :contains "subject" "paid", body :text :contains "paid"), anyof (header :contains "subject" "in March", body :text :contains "in March")) {')
    expect(text).toContain('require ["imap4flags", "fileinto", "body"];')
    const first = 'allof (header :contains "from" "news@", header :contains ["to", "cc"] "team", header :contains "content-type" "multipart/mixed")'
    expect(text).toContain(`if ${first} {\n  addflag "\\\\Seen \\\\Flagged";\n}`)
    expect(text).toContain(`if ${first} {\n  fileinto "Work/Projects";\n}`)
    expect(text).toContain('if allof (header :contains "subject" "Invoice", anyof (header :contains "subject" "paid", body :text :contains "paid")) {\n  addflag "\\\\Seen";\n}')
    expect(text).toContain('} elsif allof (header :contains "from" "spam") {\n  fileinto "Trash";\n}')
  })

  it('files mail once, where the first filter that moves it says', () => {
    const rules = [
      { id: 'r1', when: { sender: 'a@x.de' }, then: { folder: 'Work' } },
      { id: 'r2', when: { subject: 'invoice' }, then: { folder: 'Money', star: true } },
      { id: 'r3', when: { subject: 'invoice' }, then: { read: true } },
    ]
    const text = sieveScript({ rules, include: 'mine' }, options)
    const at = (part) => text.indexOf(part)
    expect(at('addflag "\\\\Flagged"')).toBeLessThan(at('fileinto "Work"'))
    expect(at('addflag "\\\\Seen"')).toBeLessThan(at('fileinto "Work"'))
    expect(text).toContain('fileinto "Work";\n} elsif allof (header :contains "subject" "invoice") {\n  fileinto "Money";\n}')
    expect(text).not.toContain('stop;')
    expect(at('fileinto "Money"')).toBeLessThan(at('include :personal "mine"'))
  })

  it('does not match addresses that have the sender’s in them', () => {
    const text = sieveScript({ rules: [{ id: 'r1', when: { sender: 'anne@company.com' }, then: { trash: true } }] }, options)
    expect(text).toContain('if allof (address :all :is "from" "anne@company.com") {\n  fileinto "Trash";\n}')
  })

  it('forwards a copy, keeping the mail', () => {
    const text = sieveScript({ rules: [{ id: 'r1', when: { from: 'boss' }, then: { forward: 'phone@example.com', folder: 'Work/Projects' } }] }, { ...options, extensions: [...options.extensions, 'copy'] })
    expect(text).toContain('if allof (header :contains "from" "boss") {\n  redirect :copy "phone@example.com";\n}')
    expect(text).toContain('"copy"')
    expect(text.indexOf('redirect :copy')).toBeLessThan(text.indexOf('fileinto "Work/Projects"'))
  })

  it('leaves out mail with any of the words it must not have', () => {
    const text = sieveScript({ rules: [{ id: 'r1', when: { from: 'shop', unless: 'draft "old copy"' }, then: { read: true } }] }, options)
    expect(text).toContain('if allof (header :contains "from" "shop", not anyof (header :contains "subject" "draft", body :text :contains "draft", header :contains "subject" "old copy", body :text :contains "old copy")) {')
    expect(text).toContain('"body"')
  })

  it('needs the extensions it uses', () => {
    expect(() => sieveScript({ rules: [{ when: { words: 'x' }, then: { read: true } }] }, { extensions: ['imap4flags'] })).toThrow('lacks body')
  })
})

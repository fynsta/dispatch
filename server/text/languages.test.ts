import { describe, expect, it } from 'vitest'
import { languagesOf, wordsFor, writtenIn } from './languages.ts'

describe('the mail’s languages', () => {
  it('combines declarations, nested languages and the text’s evidence', () => {
    expect(
      languagesOf({
        html: '<html lang="fr-CH"><body><span lang="de">Anbei die Datei.</span></body></html>',
        subject: 'Your verification code',
      }),
    ).toEqual(expect.arrayContaining(['fr', 'de', 'en']))
    expect(languagesOf({ text: '您的验证码是 482913' })).toContain('zh')
    expect(languagesOf({ text: 'ファイルを添付しました。' })).toContain('ja')
    expect(languagesOf({ text: '20 novembre 2026' })).toContain('fr')
  })

  it('reads the HTML where the text part holds only a line break', () => {
    const html = '<p>Bonjour Madame, nous vous remercions pour votre message. Nous vous souhaitons une excellente journée et espérons vous revoir très prochainement.</p>'
    expect(languagesOf({ html, text: '\n' })).toContain('fr')
  })

  it('recognizes prose without requiring any feature’s keywords', () => {
    const text =
      'Bonjour Madame, nous vous remercions pour votre message. Nous vous souhaitons une excellente journée et espérons vous revoir très prochainement.'
    expect(languagesOf({ text })).toContain('fr')
  })

  it('does not invent a language for codes, links, or an unsupported declaration', () => {
    expect(languagesOf({ html: '<p lang="xx">482913</p>' })).toEqual([])
    expect(languagesOf({ text: '482913' })).toEqual([])
    expect(languagesOf({ html: '<p data-lang="fr">482913</p>' })).toEqual([])
  })

  it('tells the one language a message is written in, when there is enough of it', () => {
    expect(writtenIn('Bonjour Fynn, merci pour ton message. Est-ce qu’on peut se voir jeudi après-midi pour parler du projet ? Bonne journée, Claire')).toBe('fr')
    expect(writtenIn('Hi Fynn, thanks for the update. Can we move the meeting to Thursday afternoon? I have a conflict on Wednesday. Best, Anna')).toBe('en')
    expect(writtenIn('こんにちは、フィンさん。明日の会議の件ですが、午後三時からでよろしいでしょうか。')).toBe('ja')
    expect(writtenIn('你好，请发下你的订单号\n\n发自我的iPhone')).toBe('zh')
    expect(writtenIn('谢谢')).toBe('zh')
    expect(writtenIn('감사합니다')).toBe('ko')
    expect(writtenIn('ありがとう')).toBe('ja')
    expect(writtenIn('Thanks, see you at 王府井 tomorrow')).toBeUndefined()
    expect(writtenIn('Merci, à jeudi !')).toBeUndefined()
    expect(writtenIn('https://example.com/a-very-long-link-that-says-nothing-at-all-about-what-language-anyone-writes-in anna@example.com')).toBeUndefined()
  })

  it('does not count the blank characters a newsletter pads its preheader with', () => {
    const padding = `${' ‌'.repeat(100)}${'ㅤ'.repeat(200)}`
    expect(writtenIn(`Let’s get into all the little details\n\n${padding}\n\n${padding}`)).toBeUndefined()
    expect(languagesOf({ text: `${padding}\n\n${padding}` })).toEqual([])
  })

  it('tells no language when another is nearly as likely', () => {
    // English whose letter patterns are about as French ("information", "requirements"): franc puts French first, just.
    expect(writtenIn('Important information\nRemember to check the latest travel requirements before you fly.\nGet ready for your trip\nOnly five days left until your trip.')).toBeUndefined()
    expect(writtenIn('Important information regarding your reservation. Please consult the conditions and the documentation before departure.')).toBe('en')
    expect(writtenIn('Ihre Bestellung wurde versandt und kommt am Donnerstag an. Verfolgen Sie Ihr Paket in der App oder auf der Website.')).toBe('de')
  })

  it('keeps vocabulary scoped to evidence, with standard labels shared', () => {
    expect(wordsFor('attachment', ['en']).test('en pièce jointe')).toBe(false)
    expect(wordsFor('attachment', ['fr']).test('en pièce jointe')).toBe(true)
    expect(wordsFor('checkIn', ['ja']).test('Check-in:')).toBe(true)
    expect(wordsFor('code', []).test('OTP:')).toBe(true)
  })
})

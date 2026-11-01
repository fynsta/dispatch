import { describe, expect, it } from 'vitest'
import { languagesOf, wordsFor } from './languages.ts'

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

  it('keeps vocabulary scoped to evidence, with standard labels shared', () => {
    expect(wordsFor('attachment', ['en']).test('en pièce jointe')).toBe(false)
    expect(wordsFor('attachment', ['fr']).test('en pièce jointe')).toBe(true)
    expect(wordsFor('checkIn', ['ja']).test('Check-in:')).toBe(true)
    expect(wordsFor('code', []).test('OTP:')).toBe(true)
  })
})

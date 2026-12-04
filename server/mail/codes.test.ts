import { describe, expect, it } from 'vitest'
import { codeOf } from './codes.ts'

describe('codeOf', () => {
  it('reads French and Chinese verification mail whatever the app’s language', () => {
    expect(codeOf({ text: 'Votre code de vérification est 482913' })).toBe('482913')
    expect(codeOf({ html: '<html lang="zh"><body><p>您的验证码是</p><code>482913</code></body></html>' })).toBe(
      '482913',
    )
    expect(
      codeOf({
        html: '<html lang="fr"><body><p>Votre code de vérification</p><p>Commande: 129843</p><code>482913</code></body></html>',
      }),
    ).toBe('482913')
  })

  it.each([
    'Su código de verificación es 482913.',
    'Il tuo codice di verifica è 482913.',
    'Seu código de verificação é 482913.',
    'Je verificatiecode is 482913.',
    '您的验证码是482913，请勿分享。',
    '確認コードは482913です。',
    '인증 코드는 482913입니다.',
    'Twój kod weryfikacyjny to 482913.',
    'Ваш код подтверждения: 482913.',
  ])('reads the localized code in %s', (text) => {
    expect(codeOf({ text })).toBe('482913')
  })

  it('reads a German code below a long sign-in link', () => {
    const link = `https://example.com/auth/magic-link?token=${'a1'.repeat(300)}`
    const text = `Bestätigen Sie Ihre E-Mail-Adresse\n\nNutzen Sie die Schaltfläche unten oder geben Sie den Code ein.\n\nWeiter\n[${link}]\n\nOder geben Sie diesen Code auf der Seite ein, von der Sie kommen:\n\n 7AEBV2\n\nDieser Code gilt einmal und läuft in 60 Minuten ab.`
    expect(codeOf({ subject: 'Bestätigen Sie Ihre E-Mail-Adresse', text })).toBe('7AEBV2')
  })

  it('reads a code after the words that say so', () => {
    expect(
      codeOf({
        subject: 'Verify your email',
        text: 'Hi Fynn,\n\nYour verification code is 724403. It expires in 10 minutes.',
      }),
    ).toBe('724403')
    expect(
      codeOf({ subject: 'Sign in', text: 'Security code: 4829136\n\nIf you didn’t ask for it, ignore this.' }),
    ).toBe('4829136')
  })

  it('reads a code alone on a line below its words', () => {
    const text =
      'Hello,\n\nUse the code below to sign in to your account. It is valid for 15 minutes and can be used once.\n\n    724403\n\nDidn’t ask for it? Someone may have typed your address by mistake.\n\n© 2026 Example Inc., 1 Main St, Springfield 12345'
    expect(codeOf({ subject: 'Your sign-in code', text })).toBe('724403')
  })

  it('reads one before the words, and in the subject', () => {
    expect(codeOf({ subject: '482913 is your Instagram code', text: 'Someone tried to log in.' })).toBe('482913')
    expect(codeOf({ subject: 'G-724403 is your Google verification code', text: '' })).toBe('724403')
  })

  it('reads German mail', () => {
    expect(
      codeOf({ subject: 'Dein Bestätigungscode', text: 'Hallo,\n\ndein Bestätigungscode lautet 5821.\n\nViele Grüße' }),
    ).toBe('5821')
    expect(codeOf({ subject: 'Anmeldung', text: 'Ihr Einmalpasswort: 193 842' })).toBe('193842')
  })

  it('takes grouped digits as one code', () => {
    expect(codeOf({ subject: 'Confirm your email', text: 'Your confirmation code is 123-456.' })).toBe('123456')
    expect(codeOf({ subject: 'Login', text: 'Your login code: X7K2PQ' })).toBe('X7K2PQ')
  })

  it('reads the HTML where the text part says nothing', () => {
    const html =
      '<h2>Welcome</h2><p>Enter this code to confirm it’s you:</p><p style="font-size:32px;letter-spacing:8px">930 271</p><p>© 2026 Acme · <a href="https://acme.example/help/724403">Help</a></p>'
    expect(codeOf({ subject: 'Confirm it’s you', text: '', html })).toBe('930271')
    expect(
      codeOf({ subject: 'Autumn sale', text: '', html: '<p>20% off, until 2026-11-01. Order 482913.</p>' }),
    ).toBeNull()
  })

  it('takes nothing from mail that says nothing of a code', () => {
    expect(
      codeOf({ subject: 'Your order 482913 has shipped', text: 'Track it at https://shop.example.com/t/724403' }),
    ).toBeNull()
    expect(codeOf({ subject: 'Meeting', text: 'See you in room 4021 at 1400.' })).toBeNull()
  })

  it('leaves numbers that only look like codes', () => {
    expect(
      codeOf({
        subject: '[fynsta/dispatch] Review your code (#1234)',
        text: 'Order #482913, €1250 paid. Call +49 30 123456.',
      }),
    ).toBeNull()
    expect(
      codeOf({ subject: 'Your code', text: 'Sent 2026 from Berlin.\nhttps://example.com/c/724403\nOrder no. 482913' }),
    ).toBeNull()
    expect(codeOf({ subject: 'Security code', text: 'Total: USD 4821.50 on 12.05.2026' })).toBeNull()
  })

  it('takes a capitalised word for none', () => {
    expect(codeOf({ subject: 'Your code', text: 'Read the FAQ about SECURITY and HTTPS.' })).toBeNull()
    expect(codeOf({ text: 'Your verification code: ABCD482913' })).toBeNull()
  })
})

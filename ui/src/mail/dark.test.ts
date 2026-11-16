import { describe, expect, it } from 'vitest'
import { darken, paintsItself } from './dark'

/** The style a paragraph with `style` comes out with. */
const turned = (style: string) => darken(`<p style="${style}">x</p>`).match(/style="([^"]*)"/)![1]

describe('dark colours', () => {
  it('turns white into the reader’s page and black into its text', () => {
    expect(turned('background-color: #ffffff')).toBe('background-color: #12171b')
    expect(turned('color: #000')).toBe('color: #e6ebee')
    expect(turned('background: white; color: black')).toBe('background: #12171b; color: #e6ebee')
  })

  it('turns light backgrounds dark, keeping their hue', () => {
    const [r, g, b] = rgb(turned('background: #e8f0fe'))
    expect(Math.max(r, g, b)).toBeLessThan(60)
    expect(b).toBeGreaterThan(r)
  })

  it('keeps dark backgrounds and light text, as on a coloured button', () => {
    expect(turned('background: #245acb; color: #ffffff')).toBe('background: #245acb; color: #ffffff')
    expect(turned('background-color: #1a1a2e')).toBe('background-color: #1a1a2e')
  })

  it('makes dark text light, keeping its hue, and grey text less light than black', () => {
    const [r, g, b] = rgb(turned('color: #0563c1'))
    expect(b).toBeGreaterThan(200)
    expect(b).toBeGreaterThan(r)
    expect(rgb(turned('color: #333333'))[0]).toBeGreaterThan(rgb(turned('color: #7f7f7f'))[0])
    expect(rgb(turned('color: #333333'))[0]).toBeLessThan(rgb(turned('color: black'))[0])
  })

  it('turns light and black lines over, keeping dark grey and coloured ones', () => {
    expect(turned('border: 1px solid #000')).toBe('border: 1px solid #e6ebee')
    expect(rgb(turned('border-top: solid #e1e1e1 1pt'))[0]).toBeLessThan(60)
    expect(turned('border-left: 4px solid #ffb300')).toBe('border-left: 4px solid #ffb300')
    expect(turned('border-color: #30363d')).toBe('border-color: #30363d')
  })

  it('keeps transparency', () => {
    expect(turned('background: rgba(255, 255, 255, 0.8)')).toBe('background: rgba(18, 23, 27, 0.8)')
  })

  it('reads every way CSS writes a colour', () => {
    for (const white of ['#fff', '#FFFFFF', '#ffff', 'rgb(255, 255, 255)', 'rgb(100% 100% 100%)', 'hsl(0, 0%, 100%)', 'WHITE'])
      expect(turned(`background: ${white}`)).toBe('background: #12171b')
  })

  it('leaves alone what is not a colour', () => {
    expect(turned('background: url(https://example.com/white.png) no-repeat')).toBe('background: url(https://example.com/white.png) no-repeat')
    expect(turned('font-family: White Rabbit; color: transparent')).toBe('font-family: White Rabbit; color: transparent')
    expect(turned('color: var(--white); border-color: currentColor')).toBe('color: var(--white); border-color: currentColor')
    expect(turned('color: #ggg')).toBe('color: #ggg')
  })

  it('turns style sheets, leaving their selectors alone', () => {
    const html = darken('<style>p.MsoNormal { color: black } .white:hover, #fade { background: #ffffff !important }</style><p>x</p>')
    expect(html).toContain('p.MsoNormal { color: #e6ebee }')
    expect(html).toContain('.white:hover, #fade { background: #12171b !important }')
  })

  it('turns the colours HTML attributes set', () => {
    const html = darken('<body bgcolor="#ffffff" text="#000000" link="#0000ee"><table bgcolor="white"><tr><td><font color="#000">x</font></td></tr></table></body>')
    expect(html).toContain('bgcolor="#12171b" text="#e6ebee"')
    expect(html).toContain('<table bgcolor="#12171b">')
    expect(html).toContain('<font color="#e6ebee">')
    expect(html).not.toContain('link="#0000ee"')
  })
})

describe('mail with a look of its own', () => {
  it('is mail that paints a background or shows a picture', () => {
    expect(paintsItself('<table bgcolor="#f1ede4"><tr><td>Menu</td></tr></table>')).toBe(true)
    expect(paintsItself('<div style="background-color: #2f5d50; color: #fff">Sale</div>')).toBe(true)
    expect(paintsItself('<p style="background:url(cid:bg)">x</p>')).toBe(true)
    expect(paintsItself('<p>Our logo</p><img src="cid:logo">')).toBe(true)
  })

  it('is not mail of text alone, as Gmail and Dispatch write it, even with a quote', () => {
    expect(paintsItself('<div dir="ltr">Hi Mila,<div><br></div><div>see you tonight.</div></div>')).toBe(false)
    expect(paintsItself('<p>Yes!</p><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">Lake trip?</blockquote>')).toBe(false)
    expect(paintsItself('<p style="color: #555">A background check</p>')).toBe(false)
  })
})

describe('mail built to make the scan slow', () => {
  it.each([
    ['a style sheet of one long word', `<style>${'a'.repeat(60_000)}</style><p>x`],
    ['unclosed url( and rgb( after a colon', `<p style="color:${'url('.repeat(20_000)}">x</p>`],
    ['a colon and spaces', `<p style="color:${' '.repeat(40_000)}">x</p>`],
  ])('turns %s in linear time', (_name, html) => {
    const start = performance.now()
    darken(html)
    expect(performance.now() - start).toBeLessThan(1000)
  })
})

const rgb = (style: string) => {
  const hex = style.match(/#([0-9a-f]{6})/)![1]
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
}

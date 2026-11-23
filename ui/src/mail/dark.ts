import { MAIL_COLOURS } from './mailColours'
import { clamp } from '../../../server/numbers.ts'

/**
 * Converts HTML mail to the dark scheme, like Apple Mail and Outlook: light backgrounds turn dark and dark text and
 * lines turn light, keeping their hue; white becomes the reader's background and black its text color. Colors that
 * already work on a dark page (white text on a colored button) are kept. Only colors the mail specifies change;
 * the rest is styled by the frame's dark style.
 */
export function darken(html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  for (const style of doc.querySelectorAll('style')) style.textContent = turnStyle(style.textContent ?? '')
  for (const element of doc.querySelectorAll('[style]')) element.setAttribute('style', turnStyle(element.getAttribute('style')!))
  for (const [selector, attribute, role] of ATTRIBUTES)
    for (const element of doc.querySelectorAll(selector)) element.setAttribute(attribute, turn(element.getAttribute(attribute)!, role))
  return doc.documentElement.outerHTML
}

export function paintsItself(html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const paints = (css: string | null) => /(?:^|[;{\s])background(?:-color|-image)?\s*:/i.test(css ?? '')
  return !!doc.querySelector('img, [bgcolor], [background]') || [...doc.querySelectorAll('[style]')].some((e) => paints(e.getAttribute('style'))) || [...doc.querySelectorAll('style')].some((s) => paints(s.textContent))
}

/** What a color is used for: background, text or a line. */
type Role = 'back' | 'text' | 'line'

const ATTRIBUTES: [string, string, Role][] = [
  ['[bgcolor]', 'bgcolor', 'back'],
  ['[color]', 'color', 'text'],
  ['[bordercolor]', 'bordercolor', 'line'],
  ['body[text]', 'text', 'text'],
  ['body[link]', 'link', 'text'],
  ['body[vlink]', 'vlink', 'text'],
  ['body[alink]', 'alink', 'text'],
]

function roleOf(property: string): Role | null {
  const p = property.toLowerCase()
  if (p.startsWith('background')) return 'back'
  if (/^(?:border|outline|column-rule)/.test(p)) return 'line'
  if (p === 'color' || p.endsWith('-color') || ['fill', 'stroke', 'text-decoration', '-webkit-text-fill-color'].includes(p)) return 'text'
  return null
}

/** Converts the colors in declarations (a style attribute or a whole stylesheet); selectors and at-rules are left alone. */
const turnStyle = (css: string) => css.replace(/(?<![\w-])([\w-]+)(\s*:\s*)([^;{}]+)/g, (declaration, property: string, colon: string, value: string) => {
  const role = roleOf(property)
  return role ? property + colon + turn(value, role) : declaration
})

// Matches colors in a value, skipping url() and quoted strings; a named color must be a standalone word, not part of a class or ID.
const TOKEN = /url\([^()]*\)|"[^"]*"|'[^']*'|#[0-9a-f]+\b|\b(?:rgba?|hsla?)\([^()]*\)|(?<![\w.#-])[a-z]+(?![\w-])/gi

function turn(value: string, role: Role) {
  return value.replace(TOKEN, (token) => {
    const color = parse(token)
    if (!color) return token
    const turned = ROLES[role](oklab(color))
    return turned ? format(turned, color[3]) : token
  })
}

// The reader's dark page and text colors, which white and black map to.
const PAGE = oklab(parse(MAIL_COLOURS.dark.page)!)
const INK = oklab(parse(MAIL_COLOURS.dark.ink)!)
// Minimum lightness for text: as light as the scheme's faintest text.
const LEAST_TEXT = 0.62

/** Inverts a color's lightness (white maps to the page color, black to the ink) keeping their tint; a `curve` below 1 lifts dark shades faster. */
function inverted([l, a, b]: Lab, curve = 1): Lab {
  const flip = (1 - l) ** curve
  return [PAGE[0] + flip * (INK[0] - PAGE[0]), a + PAGE[1] + flip * (INK[1] - PAGE[1]), b + PAGE[2] + flip * (INK[2] - PAGE[2])]
}

/** For each role, the color it turns into, or null to keep it. */
const ROLES: Record<Role, (lab: Lab) => Lab | null> = {
  back: (lab) => {
    const dark = inverted(lab)
    return dark[0] < lab[0] ? dark : null
  },
  // Dark grey body text turns nearly as bright as black does, so lighter grey used for secondary text ends up dimmer still.
  text: (lab) => {
    const light = inverted(lab, 0.6)
    const turned = light[0] > lab[0] ? light : lab
    if (turned === lab && lab[0] >= LEAST_TEXT) return null
    return [Math.max(turned[0], LEAST_TEXT), turned[1], turned[2]]
  },
  // Light grey rules and borders turn dark, black ones turn light; dark grey ones (made for a dark page) and colored accent ones stay.
  line: (lab) => (Math.hypot(lab[1], lab[2]) < 0.06 && (lab[0] > 0.5 || lab[0] < 0.25) ? inverted(lab) : null),
}

type Rgba = [number, number, number, number]
type Lab = [number, number, number]

function parse(token: string): Rgba | null {
  const lower = token.toLowerCase()
  if (lower.startsWith('#')) return hex(lower.slice(1))
  const fn = lower.match(/^(rgba?|hsla?)\((.*)\)$/)
  if (!fn) return NAMED.has(lower) ? hex(NAMED.get(lower)!) : null
  const parts = fn[2].split(/[\s,/]+/).filter(Boolean)
  if (parts.length < 3 || parts.length > 4) return null
  const number = (p: string, scale: number) => (p.endsWith('%') ? (parseFloat(p) / 100) * scale : parseFloat(p))
  const alpha = parts[3] === undefined ? 1 : number(parts[3], 1)
  if (fn[1].startsWith('rgb')) {
    const [r, g, b] = parts.slice(0, 3).map((p) => number(p, 255) / 255)
    return [r, g, b, alpha].some(Number.isNaN) ? null : [r, g, b, alpha]
  }
  const [h, s, l] = [parseFloat(parts[0]), number(parts[1], 1), number(parts[2], 1)]
  if ([h, s, l, alpha].some(Number.isNaN)) return null
  const k = (n: number) => (n + h / 30) % 12
  const f = (n: number) => l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
  return [f(0), f(8), f(4), alpha]
}

function hex(digits: string): Rgba | null {
  if (![3, 4, 6, 8].includes(digits.length) || /[^0-9a-f]/i.test(digits)) return null
  const full = digits.length <= 4 ? [...digits].map((d) => d + d).join('') : digits
  const [r, g, b, a = 255] = full.match(/../g)!.map((pair) => parseInt(pair, 16))
  return [r / 255, g / 255, b / 255, a / 255]
}

/** Formats `lab` as an sRGB CSS color with the given alpha, reducing chroma if it falls outside the gamut. */
function format(lab: Lab, alpha: number) {
  let rgb = linear(lab)
  if (!inGamut(rgb)) {
    let [low, high] = [0, 1]
    for (let i = 0; i < 12; i++) {
      const mid = (low + high) / 2
      if (inGamut(linear([lab[0], lab[1] * mid, lab[2] * mid]))) low = mid
      else high = mid
    }
    rgb = linear([lab[0], lab[1] * low, lab[2] * low])
  }
  const [r, g, b] = rgb.map((c) => Math.round(255 * clamp(c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055, 0, 1)))
  if (alpha < 1) return `rgba(${r}, ${g}, ${b}, ${+alpha.toFixed(3)})`
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

const inGamut = (rgb: number[]) => rgb.every((c) => c >= -0.0005 && c <= 1.0005)

// OKLab, a perceptually uniform space: Björn Ottosson's conversion from and to linear sRGB.
function oklab([r, g, b]: Rgba | number[]): Lab {
  const [lr, lg, lb] = [r, g, b].map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}

function linear([L, a, b]: Lab) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
}

// CSS named colors.
const NAMED = new Map(
  `aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd
  blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed
  cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9
  darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f
  darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969
  dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700
  goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0
  khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff
  lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa
  lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6
  magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371
  mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1
  moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6
  palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd
  powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460
  seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa
  springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff
  whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32`
    .trim()
    .split(/\s+/)
    .flatMap((word, i, all) => (i % 2 ? [] : [[word, all[i + 1]] as const])),
)

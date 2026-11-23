/*
 * What the pages the server serves on its own share (the sign-in notice, the booking pages): Dispatch's colours and type
 * (ui/src/styles.css), light or dark following the browser, its stamp (assets/logo.svg) and Lucide's icons, all inline,
 * as the app's fonts and assets aren't served by name.
 */

export const STAMP = `<svg viewBox="119 119 786 786" aria-hidden="true"><path fill="var(--accent)" d="M153.6 119.47H183.47A34.13 34.13 0 0 0 251.73 119.47H281.6A34.13 34.13 0 0 0 349.87 119.47H379.73A34.13 34.13 0 0 0 448 119.47H477.87A34.13 34.13 0 0 0 546.13 119.47H576A34.13 34.13 0 0 0 644.27 119.47H674.13A34.13 34.13 0 0 0 742.4 119.47H772.27A34.13 34.13 0 0 0 840.53 119.47H870.4A34.13 34.13 0 0 0 904.53 153.6V183.47A34.13 34.13 0 0 0 904.53 251.73V281.6A34.13 34.13 0 0 0 904.53 349.87V379.73A34.13 34.13 0 0 0 904.53 448V477.87A34.13 34.13 0 0 0 904.53 546.13V576A34.13 34.13 0 0 0 904.53 644.27V674.13A34.13 34.13 0 0 0 904.53 742.4V772.27A34.13 34.13 0 0 0 904.53 840.53V870.4A34.13 34.13 0 0 0 870.4 904.53H840.53A34.13 34.13 0 0 0 772.27 904.53H742.4A34.13 34.13 0 0 0 674.13 904.53H644.27A34.13 34.13 0 0 0 576 904.53H546.13A34.13 34.13 0 0 0 477.87 904.53H448A34.13 34.13 0 0 0 379.73 904.53H349.87A34.13 34.13 0 0 0 281.6 904.53H251.73A34.13 34.13 0 0 0 183.47 904.53H153.6A34.13 34.13 0 0 0 119.47 870.4V840.53A34.13 34.13 0 0 0 119.47 772.27V742.4A34.13 34.13 0 0 0 119.47 674.13V644.27A34.13 34.13 0 0 0 119.47 576V546.13A34.13 34.13 0 0 0 119.47 477.87V448A34.13 34.13 0 0 0 119.47 379.73V349.87A34.13 34.13 0 0 0 119.47 281.6V251.73A34.13 34.13 0 0 0 119.47 183.47V153.6A34.13 34.13 0 0 0 153.6 119.47Z"/><path fill="var(--accent-fg)" fill-rule="evenodd" d="M204.8 204.8H819.2V819.2H204.8Z M221.87 221.87V802.13H802.13V221.87Z"/><path fill="var(--accent-fg)" d="M384 341.33H486.4A170.67 170.67 0 0 1 486.4 682.67H384A17.07 17.07 0 0 1 366.93 665.6V358.4A17.07 17.07 0 0 1 384 341.33Z"/></svg>`

/** A Lucide icon of `size` pixels, stroked in the text's colour. */
export const icon = (d: string, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`

export const CHECK_PATH = '<path d="M20 6 9 17l-5-5"/>'

/** The colours, as custom properties on :root, and what every page sets first. */
export const PAGE_STYLE = `
:root {
  --bg: #f6f8fa; --raised: #ffffff; --line: #e2e7eb; --field: #d3dae0; --chip: #edf1f5;
  --fg: #192127; --muted: #525e66; --faint: #8a959c; --accent: #245acb; --accent-fg: #ffffff; --tint: #e8effc; --tint-line: #c9d6f2;
  --ok: #17733f; --ok-tint: #e3f4ea; --danger: #b42318; --danger-fg: #ffffff; --danger-tint: #fdecea;
  --shadow: 0 24px 64px rgba(25, 33, 39, 0.10), 0 2px 8px rgba(25, 33, 39, 0.05);
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0e1215; --raised: #192025; --line: #283038; --field: #36404a; --chip: #232b32;
    --fg: #e6ebee; --muted: #a3aeb5; --faint: #6d7880; --accent: #8cadf8; --accent-fg: #0d1520; --tint: #1f2c45; --tint-line: #34497a;
    --ok: #6fd39a; --ok-tint: #173326; --danger: #ff9b8f; --danger-fg: #2a0c08; --danger-tint: #3a1d1a;
    --shadow: 0 24px 64px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.06);
    color-scheme: dark;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0; min-height: 100vh; background: var(--bg); color: var(--fg);
  font: 14px/1.5 'DM Sans Variable', 'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  -webkit-font-smoothing: antialiased;
}
h1, h2 { font-family: 'Manrope Variable', 'Manrope', 'DM Sans Variable', -apple-system, sans-serif; }
p { margin: 0; color: var(--muted); }
`

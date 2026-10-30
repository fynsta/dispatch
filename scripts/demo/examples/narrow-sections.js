// Each section in a narrow window: nothing wider than the window, so no sideways scrollbar or strip beside it.
//
//   WIDTH=720 HEIGHT=700 SHOTS=<folder> scripts/demo/run.sh scripts/demo/examples/narrow-sections.js
async ({ sleep, keydown, shot }) => {
  const seen = []
  const key = (k) => keydown(document.body, k)
  const scrollsSideways = () =>
    [...document.querySelectorAll('body *')]
      .filter((el) => el.scrollWidth > el.clientWidth + 1 && !['visible', 'hidden', 'clip'].includes(getComputedStyle(el).overflowX))
      .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')} ${el.clientWidth} < ${el.scrollWidth}`)
  for (const [name, k] of [['mail', 'i'], ['calendar', 'c'], ['tasks', 'k'], ['people', 'p'], ['feeds', 'f']]) {
    key('g')
    key(k)
    await sleep(1500)
    seen.push({ name, window: innerWidth, page: document.documentElement.scrollWidth, scrolls: scrollsSideways() })
    await shot(`narrow-${name}`)
  }
  return seen
}

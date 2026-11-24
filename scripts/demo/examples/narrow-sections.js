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

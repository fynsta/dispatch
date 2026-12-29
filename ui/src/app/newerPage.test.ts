import { afterEach, describe, expect, it, vi } from 'vitest'
import { offerNewerPage } from './newerPage'

const page = (script: string) => `<!doctype html><script type="module" crossorigin src="${script}"></script>`

function shown(script: string, served: Response | Error) {
  const tag = document.createElement('script')
  tag.type = 'module'
  tag.setAttribute('src', script)
  document.head.append(tag)
  vi.stubGlobal('fetch', vi.fn(() => (served instanceof Error ? Promise.reject(served) : Promise.resolve(served))))
}

afterEach(() => {
  document.head.replaceChildren()
  vi.unstubAllGlobals()
})

describe('a page the server has a newer build of', () => {
  it('offers to reload', async () => {
    shown('./assets/index-old.js', new Response(page('./assets/index-new.js')))
    const offer = vi.fn()
    await offerNewerPage(offer)
    expect(offer).toHaveBeenCalledWith('Dispatch was updated.', { label: 'Reload', run: expect.any(Function) })
  })

  it('offers nothing while the server has the same build', async () => {
    shown('./assets/index-old.js', new Response(page('./assets/index-old.js')))
    const offer = vi.fn()
    await offerNewerPage(offer)
    expect(offer).not.toHaveBeenCalled()
  })

  it('offers nothing while the page can’t be fetched', async () => {
    const offer = vi.fn()
    shown('./assets/index-old.js', new Response('Bad gateway', { status: 502 }))
    await offerNewerPage(offer)
    shown('./assets/index-old.js', new Error('offline'))
    await offerNewerPage(offer)
    expect(offer).not.toHaveBeenCalled()
  })
})

import { afterEach, describe, expect, it } from 'vitest'
import { dataFile, resetData } from '../../test/platform.js'
import * as templates from './templates.js'

const pdf = { filename: 'price-list.pdf', contentType: 'application/pdf', size: 5, content: 'JVBERg==' }
const draft = (fields = {}) => ({ accountId: 'a1', to: 'Anna <anna@x.com>', cc: '', bcc: '', subject: 'Prices', text: 'Hi {first_name},\n\nattached.', attachments: [pdf], ...fields })

afterEach(resetData)

describe('templates', () => {
  it('keeps a message with its files, and lists it without what they hold', () => {
    const saved = templates.save('prices', { ...draft(), quote: '<p>old</p>', saved: { uid: 3 } })
    expect(saved).toEqual({ id: saved.id, name: 'prices', accountId: 'a1', to: 'Anna <anna@x.com>', cc: '', bcc: '', subject: 'Prices', text: 'Hi {first_name},\n\nattached.', attachments: [{ filename: 'price-list.pdf', contentType: 'application/pdf', size: 5 }] })
    expect(templates.list()).toEqual([saved])
    expect(templates.get(saved.id).attachments).toEqual([pdf])
    // What a draft carries of the message it answers, and where it is saved, are not the template's.
    expect(dataFile('templates.json')[0]).not.toHaveProperty('quote')
    expect(dataFile('templates.json')[0]).not.toHaveProperty('saved')
  })

  it('names it as a snippet is named, one word after ;', () => {
    expect(templates.save(' ;price list ', draft()).name).toBe('price-list')
    expect(() => templates.save(' ; ', draft())).toThrow('needs a name')
  })

  it('replaces the template of the same name, whatever its case, keeping its ID', () => {
    const first = templates.save('prices', draft())
    const second = templates.save('Prices', draft({ subject: 'New prices', attachments: [] }))
    expect(second.id).toBe(first.id)
    expect(templates.list()).toEqual([second])
    expect(second).toMatchObject({ name: 'Prices', subject: 'New prices', attachments: [] })
  })

  it('keeps an image in the text as one', () => {
    const image = { filename: 'logo.png', contentType: 'image/png', size: 3, content: 'iVBO', cid: 'x@dispatch' }
    expect(templates.save('logo', draft({ attachments: [image] })).attachments).toEqual([{ filename: 'logo.png', contentType: 'image/png', size: 3, cid: 'x@dispatch' }])
  })

  it('renames one, unless another has the name', () => {
    const one = templates.save('prices', draft())
    templates.save('intro', draft())
    templates.rename(one.id, 'price list')
    expect(templates.list().map((t) => t.name)).toEqual(['price-list', 'intro'])
    expect(() => templates.rename(one.id, 'INTRO')).toThrow('called ;INTRO already')
  })

  it('removes one', () => {
    const one = templates.save('prices', draft())
    templates.save('intro', draft())
    templates.remove(one.id)
    expect(templates.list().map((t) => t.name)).toEqual(['intro'])
  })
})

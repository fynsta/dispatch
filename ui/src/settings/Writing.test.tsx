import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { FakeServer } from '../../../test/fake-backend'
import { WritingSettings } from './Writing'
import type { Account } from '../../../server/api/accounts.js'
import type { Settings } from '../../../server/api/settings.js'
import type { TemplateInfo } from '../../../server/api/compose.js'

const accounts: Account[] = [
  { id: 'a', kind: 'password', name: 'Anna', email: 'anna@example.com' },
  { id: 'b', kind: 'google', name: '', email: 'b@gmail.com' },
]

/** The section as Settings shows it: there until Settings closes or goes to another section. */
function setup(settings: Settings = {}, templates: TemplateInfo[] = []) {
  const onSave = vi.fn()
  const onTemplates = vi.fn()
  const onSpellcheck = vi.fn()
  const onNudges = vi.fn()
  const view = render(<WritingSettings accounts={accounts} settings={settings} templates={templates} onSave={onSave} onSpellcheck={onSpellcheck} onNudges={onNudges} onTemplates={onTemplates} />)
  return { onSave, onSpellcheck, onNudges, onTemplates, view, close: () => view.unmount(), user: userEvent.setup() }
}

describe('WritingSettings', () => {
  it('shows each account’s signature and the snippets', () => {
    setup({ signatures: { a: 'Best, Anna' }, snippets: [{ name: 'thanks', text: 'Thanks, {first_name}!' }] })
    expect(screen.getByLabelText('anna@example.com')).toHaveValue('Best, Anna')
    expect(screen.getByLabelText('b@gmail.com')).toHaveValue('')
    expect(screen.getByLabelText('anna@example.com')).toHaveAttribute('placeholder', 'Anna')
    expect(screen.getByLabelText('b@gmail.com')).toHaveAttribute('placeholder', 'No signature')
    expect(screen.getByPlaceholderText('name')).toHaveValue('thanks')
    expect(screen.getByDisplayValue('Thanks, {first_name}!')).toBeInTheDocument()
  })

  it('saves the changes once as it closes, with snippet names cleaned and empty snippets left out', async () => {
    const { onSave, close, view, user } = setup({ snippets: [{ name: 'thanks', text: 'Thanks!' }] })
    await user.type(screen.getByLabelText('anna@example.com'), 'Best, Anna')
    await user.click(screen.getByRole('button', { name: /Add snippet/ }))
    await user.click(screen.getByRole('button', { name: /Add snippet/ }))
    const names = screen.getAllByPlaceholderText('name')
    const texts = view.container.querySelectorAll('.snippet-edit textarea')
    await user.type(names[1], ';;see you')
    await user.type(texts[1], 'See you soon')
    await user.type(names[2], 'blank')
    expect(onSave).not.toHaveBeenCalled()
    close()
    expect(onSave).toHaveBeenCalledOnce()
    expect(onSave).toHaveBeenCalledWith({
      signatures: { a: 'Best, Anna' },
      snippets: [
        { name: 'thanks', text: 'Thanks!' },
        { name: 'see-you', text: 'See you soon' },
      ],
    })
  })

  it('saves nothing when nothing changed', async () => {
    const { onSave, close } = setup({ signatures: { a: 'Best' }, snippets: [{ name: 'hi', text: 'Hello' }] })
    close()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('saves nothing for an empty snippet added and left', async () => {
    const { onSave, close, user } = setup()
    await user.click(screen.getByRole('button', { name: /Add snippet/ }))
    close()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('removes a snippet', async () => {
    const { onSave, close, user } = setup({ snippets: [{ name: 'hi', text: 'Hello' }, { name: 'bye', text: 'Bye' }] })
    await user.click(screen.getAllByRole('button', { name: 'Remove snippet' })[0])
    expect(screen.getAllByPlaceholderText('name').map((input) => (input as HTMLInputElement).value)).toEqual(['bye'])
    close()
    expect(onSave).toHaveBeenCalledWith({ signatures: {}, snippets: [{ name: 'bye', text: 'Bye' }] })
  })

  describe('templates', () => {
    const pdf = { filename: 'prices.pdf', contentType: 'application/pdf', size: 4 }
    const template = (fields: Partial<TemplateInfo> = {}): TemplateInfo => ({ id: 't1', name: 'prices', to: '', cc: '', bcc: '', subject: 'Our prices', text: 'Attached.', attachments: [pdf], ...fields })

    it('lists them, with their subject and files, or says there are none', () => {
      setup({}, [template({ to: 'Anna <anna@example.com>' })])
      expect(screen.getByLabelText('Template name')).toHaveValue('prices')
      expect(screen.getByText(/To Anna <anna@example.com> · Our prices/)).toHaveTextContent('prices.pdf')
      setup()
      expect(screen.getByText('No templates yet.')).toBeInTheDocument()
    })

    it('renames one as its name is left, and removes one at once', async () => {
      const server = new FakeServer({ accounts }).install()
      server.templates = [{ ...template(), attachments: [{ ...pdf, content: 'JVBE' }] }]
      const { onTemplates, user } = setup({}, [template()])
      await user.clear(screen.getByLabelText('Template name'))
      await user.type(screen.getByLabelText('Template name'), 'price list')
      await user.tab()
      expect(server.requests('PATCH templates/t1')[0].body).toEqual({ name: 'price list' })
      expect(onTemplates).toHaveBeenLastCalledWith([template({ name: 'price-list' })])
      await user.click(screen.getByRole('button', { name: 'Remove template' }))
      expect(server.requests('DELETE templates/t1')).toHaveLength(1)
      expect(onTemplates).toHaveBeenLastCalledWith([])
    })
  })

  it('turns spelling off and on at once, on unless set off', async () => {
    const { onSpellcheck, onSave, user } = setup()
    const spelling = screen.getByRole('switch', { name: 'Check spelling as you type' })
    expect(spelling).toBeChecked()
    await user.click(spelling)
    expect(onSpellcheck).toHaveBeenCalledWith(false)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('turns the questions before a reply goes off and on at once, on unless set off', async () => {
    const { onNudges, user } = setup()
    const nudges = screen.getByRole('switch', { name: 'Check recipients before sending' })
    expect(nudges).toBeChecked()
    await user.click(nudges)
    expect(onNudges).toHaveBeenCalledWith(false)
  })

  it('shows spelling off where it was turned off', () => {
    setup({ spellcheck: false })
    expect(screen.getByRole('switch', { name: 'Check spelling as you type' })).not.toBeChecked()
  })
})

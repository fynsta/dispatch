import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeServer } from '../../../test/fake-backend'
import { WritingSettings } from './Writing'
import { DEFAULT_SHOWN_SETTINGS, type ShownSettings } from '../../../server/api/settings.ts'
import type { TemplateInfo } from '../../../server/api/compose.ts'

const accounts = [{ id: 'a', kind: 'password' as const, name: 'Anna', email: 'anna@example.com' }]

const two = [...accounts, { id: 'b', kind: 'password' as const, name: 'Work', email: 'anna@work.example' }]

function setup(set: Partial<ShownSettings> = {}, templates: TemplateInfo[] = [], added = accounts) {
  const settings = { ...DEFAULT_SHOWN_SETTINGS, ...set }
  const onSave = vi.fn()
  const onTemplates = vi.fn()
  const view = render(<WritingSettings settings={settings} accounts={added} defaultSendingAccount={settings.defaultSendingAccount ?? added[0].id} templates={templates} onSave={(changes) => onSave(changes)}onTemplates={onTemplates} />)
  return { onSave, onTemplates, view, close: () => view.unmount(), user: userEvent.setup() }
}

afterEach(() => vi.useRealTimers())

describe('WritingSettings', () => {
  it('shows the snippets', () => {
    setup({ snippets: [{ name: 'thanks', text: 'Thanks, {first_name}!' }] })
    expect(screen.getByPlaceholderText('name')).toHaveValue('thanks')
    expect(screen.getByDisplayValue('Thanks, {first_name}!')).toBeInTheDocument()
  })

  it('saves shortly after typing stops, and not again as it closes', () => {
    vi.useFakeTimers()
    const { onSave, close } = setup({ snippets: [{ name: 'hi', text: 'Hello' }] })
    fireEvent.change(screen.getByDisplayValue('Hello'), { target: { value: 'Hello the' } })
    act(() => void vi.advanceTimersByTime(500))
    fireEvent.change(screen.getByDisplayValue('Hello the'), { target: { value: 'Hello there' } })
    act(() => void vi.advanceTimersByTime(500))
    expect(onSave).not.toHaveBeenCalled()
    act(() => void vi.advanceTimersByTime(1000))
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ snippets: [{ name: 'hi', text: 'Hello there' }] })
    close()
    expect(onSave).toHaveBeenCalledOnce()
  })

  it('says that a snippet without a name isn’t kept', () => {
    setup({ snippets: [{ name: 'hi', text: 'Hello' }] })
    expect(screen.queryByText('Add a name to save this snippet.')).toBeNull()
    fireEvent.change(screen.getByPlaceholderText('name'), { target: { value: ';' } })
    expect(screen.getByText('Add a name to save this snippet.')).toBeInTheDocument()
  })

  it('saves the changes once as it closes', () => {
    const { onSave, close, view } = setup({ snippets: [{ name: 'thanks', text: 'Thanks!' }] })
    fireEvent.click(screen.getByRole('button', { name: /Add snippet/ }))
    fireEvent.click(screen.getByRole('button', { name: /Add snippet/ }))
    const names = screen.getAllByPlaceholderText('name')
    const texts = view.container.querySelectorAll('.snippet-edit textarea')
    fireEvent.change(names[1], { target: { value: ';;see you' } })
    fireEvent.change(texts[1], { target: { value: 'See you soon' } })
    fireEvent.change(names[2], { target: { value: 'blank' } })
    expect(onSave).not.toHaveBeenCalled()
    close()
    expect(onSave).toHaveBeenCalledOnce()
    expect(onSave).toHaveBeenCalledWith({
      snippets: [
        { name: 'thanks', text: 'Thanks!' },
        { name: 'see-you', text: 'See you soon' },
      ],
    })
  })

  it('saves nothing when nothing changed', async () => {
    const { onSave, close } = setup({ snippets: [{ name: 'hi', text: 'Hello' }] })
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
    expect(onSave).toHaveBeenCalledWith({ snippets: [{ name: 'bye', text: 'Bye' }] })
  })

  describe('templates', () => {
    const pdf = { filename: 'prices.pdf', contentType: 'application/pdf', size: 4 }
    const template = (fields: Partial<TemplateInfo> = {}): TemplateInfo => ({ id: 't1', name: 'prices', to: '', cc: '', bcc: '', subject: 'Our prices', text: 'Attached.', attachments: [pdf], ...fields })

    it('lists them, with their subject and files, or says there are none', () => {
      setup({}, [template({ to: 'Anna <anna@example.com>' })])
      expect(screen.getByLabelText('Template name')).toHaveValue('prices')
      expect(screen.getByText(/To Anna <anna@example.com> · Our prices/)).toHaveTextContent('prices.pdf')
      setup()
      expect(screen.getByText(/None yet. Save a message as one with Template/)).toBeInTheDocument()
    })

    it('renames one as its name is left, and removes one once asked', async () => {
      const server = new FakeServer({ accounts }).install()
      server.templates = [{ ...template(), attachments: [{ ...pdf, content: 'JVBE' }] }]
      const { onTemplates, user } = setup({}, [template()])
      await user.clear(screen.getByLabelText('Template name'))
      await user.type(screen.getByLabelText('Template name'), 'price list')
      await user.tab()
      expect(server.requests('PATCH templates/t1')[0].body).toEqual({ name: 'price list' })
      expect(onTemplates).toHaveBeenLastCalledWith([template({ name: 'price-list' })])
      await user.click(screen.getByRole('button', { name: 'Remove template' }))
      await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Keep/ }))
      expect(server.requests('DELETE templates/t1')).toHaveLength(0)
      await user.click(screen.getByRole('button', { name: 'Remove template' }))
      await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /^Remove / }))
      expect(server.requests('DELETE templates/t1')).toHaveLength(1)
      expect(onTemplates).toHaveBeenLastCalledWith([])
    })

    it('says why one couldn’t be renamed', async () => {
      const server = new FakeServer({ accounts }).install()
      server.on('PATCH templates/t1', () => {
        throw new Error('The disk is full.')
      })
      const { onTemplates, user } = setup({}, [template()])
      await user.type(screen.getByLabelText('Template name'), '-2027')
      await user.tab()
      expect(await screen.findByText('The disk is full.')).toBeInTheDocument()
      expect(onTemplates).not.toHaveBeenCalled()
    })
  })

  it('turns spelling off and on at once, on unless set off', async () => {
    const { onSave, user } = setup()
    const spelling = screen.getByRole('switch', { name: 'Check spelling as you type' })
    expect(spelling).toBeChecked()
    await user.click(spelling)
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ spellcheck: false })
  })

  it('turns the questions before a reply goes off and on', async () => {
    const { onSave, user } = setup()
    const nudges = screen.getByRole('switch', { name: 'Check recipients before sending' })
    expect(nudges).toBeChecked()
    await user.click(nudges)
    expect(onSave).toHaveBeenCalledWith({ nudges: false })
  })

  it('picks the default sending account', async () => {
    const { onSave, user } = setup({}, [], two)
    expect(screen.getByRole('radio', { name: 'anna@example.com' })).toBeChecked()
    await user.click(screen.getByRole('radio', { name: 'anna@work.example' }))
    expect(onSave).toHaveBeenCalledWith({ defaultSendingAccount: 'b' })
  })

  it('offers no default sending account with one account', () => {
    setup()
    expect(screen.queryByText('Default sending account')).toBeNull()
  })

  it('shows spelling off where it was turned off', () => {
    setup({ spellcheck: false })
    expect(screen.getByRole('switch', { name: 'Check spelling as you type' })).not.toBeChecked()
  })
})

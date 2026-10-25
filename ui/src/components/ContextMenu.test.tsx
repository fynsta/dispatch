import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ContextMenu } from './ContextMenu'

it('tells assistive technology an item’s key in ARIA’s words, and none for a sequence', () => {
  render(
    <ContextMenu
      x={0}
      y={0}
      withKeys
      onClose={() => {}}
      items={[
        { id: 'read', label: 'Mark read', group: 'a', keys: '⇧U', run: () => {} },
        { id: 'delete', label: 'Delete', group: 'a', keys: '⌘⌫', run: () => {} },
        { id: 'inbox', label: 'Inbox', group: 'a', keys: 'G I', run: () => {} },
        { id: 'star', label: 'Star', group: 'a', run: () => {} },
      ]}
    />,
  )
  // On the Mac, as the tests run.
  expect(screen.getAllByRole('menuitem').map((b) => b.getAttribute('aria-keyshortcuts'))).toEqual(['Shift+U', 'Meta+Backspace', null, null])
})

it('stays on screen, from its top, when it has more items than the window is tall', () => {
  window.innerHeight = 300
  const items = Array.from({ length: 30 }, (_, i) => ({ id: `item-${i}`, label: `Item ${i}`, group: 'a', run: () => {} }))
  render(<ContextMenu x={10} y={200} onClose={() => {}} items={items} />)
  expect(parseFloat(screen.getByRole('menu').style.top)).toBeGreaterThanOrEqual(0)
})

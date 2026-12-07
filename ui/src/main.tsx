import '@fontsource-variable/dm-sans/opsz.css'
import '@fontsource-variable/manrope'
import { createRoot } from 'react-dom/client'
import { call, draftWindow, menubarWindow, openSession } from './api'
import { App } from './App'
import { ComposeWindow } from './compose/ComposeWindow'
import { MenuBar } from './menubar/MenuBar'
import { holdComposingKeys, zoomOf } from './keys'
import { logUncaught } from './uncaught'
import './styles.css'

logUncaught(window)
holdComposingKeys(window)

window.addEventListener('keydown', (e) => {
  const by = zoomOf(e)
  if (by !== undefined && !e.defaultPrevented) call('POST /api/zoom', { by }).catch(() => {})
})

if (draftWindow || menubarWindow) document.getElementById('splash')?.remove()

await openSession()
createRoot(document.getElementById('root')!).render(draftWindow ? <ComposeWindow id={draftWindow} /> : menubarWindow ? <MenuBar /> : <App />)

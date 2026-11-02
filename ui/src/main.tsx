import '@fontsource-variable/dm-sans/opsz.css'
import '@fontsource-variable/manrope'
import { createRoot } from 'react-dom/client'
import { draftWindow, menubarWindow, openSession } from './api'
import { App } from './App'
import { ComposeWindow } from './compose/ComposeWindow'
import { MenuBar } from './menubar/MenuBar'
import './styles.css'

// Draft windows and the menu bar popover have no splash.
if (draftWindow || menubarWindow) document.getElementById('splash')?.remove()

await openSession()
createRoot(document.getElementById('root')!).render(draftWindow ? <ComposeWindow id={draftWindow} /> : menubarWindow ? <MenuBar /> : <App />)

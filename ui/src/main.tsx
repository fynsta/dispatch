import '@fontsource-variable/dm-sans/opsz.css'
import '@fontsource-variable/manrope'
import { createRoot } from 'react-dom/client'
import { draftWindow, openSession } from './api'
import { App } from './App'
import { ComposeWindow } from './compose/ComposeWindow'
import './styles.css'

// A draft's window shows its composer at once, without the main window's splash.
if (draftWindow) document.getElementById('splash')?.remove()

await openSession()
createRoot(document.getElementById('root')!).render(draftWindow ? <ComposeWindow id={draftWindow} /> : <App />)

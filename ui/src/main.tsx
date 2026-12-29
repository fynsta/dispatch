import '@fontsource-variable/dm-sans/opsz.css'
import '@fontsource-variable/manrope'
import { createRoot } from 'react-dom/client'
import { call, draftWindow, menubarWindow, openSession } from './api'
import { App } from './App'
import { ComposeWindow } from './compose/ComposeWindow'
import { ErrorBoundary } from './components/ErrorBoundary'
import { MenuBar } from './menubar/MenuBar'
import { SignIn } from './settings/SignIn'
import { holdComposingKeys, zoomOf } from './keys'
import { logUncaught } from './uncaught'
import './styles.css'

logUncaught(window)
holdComposingKeys(window)

window.addEventListener('keydown', (e) => {
  const by = zoomOf(e)
  if (by !== undefined && !e.defaultPrevented) call('POST /api/zoom', { by }).catch(() => {})
})

const dropSplash = () => document.getElementById('splash')?.remove()

if (draftWindow || menubarWindow) dropSplash()

const signedIn = await openSession()
if (!signedIn) dropSplash()
createRoot(document.getElementById('root')!).render(<ErrorBoundary>{!signedIn ? <SignIn /> : draftWindow ? <ComposeWindow id={draftWindow} /> : menubarWindow ? <MenuBar /> : <App />}</ErrorBoundary>)

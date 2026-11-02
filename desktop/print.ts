import { app, BrowserWindow, session } from 'electron'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

// The page to print (built by the UI's print.ts) renders in a hidden window with its own session: no scripts, its
// document served by a custom scheme, and web loads limited to the allowed addresses (those of mail whose images are
// shown). It cannot navigate elsewhere.
const PRINT_SCHEME = 'dispatch-print'
const printPages: Map<string, { html: string; contents: number; allowed: Set<string | false> }> = new Map()
const normalizedUrl = (url: string) => URL.canParse(url) && new URL(url).href
let printing: Electron.Session | undefined
function printSession() {
  if (printing) return printing
  printing = session.fromPartition('dispatch-print')
  printing.protocol.handle(PRINT_SCHEME, (request) => {
    const html = printPages.get(new URL(request.url).hostname)?.html ?? ''
    // Enforced by the response header, so the page cannot loosen it: no scripts, frames or plugins.
    const policy = "default-src 'none'; img-src data: blob: http: https:; style-src 'unsafe-inline' http: https:; font-src data: http: https:"
    return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': policy } })
  })
  printing.webRequest.onBeforeRequest((details, callback) => {
    const page = [...printPages.values()].find((p) => p.contents === details.webContentsId)
    const ok = new RegExp(`^(${PRINT_SCHEME}|data|blob):`).test(details.url) || Boolean(page?.allowed.has(normalizedUrl(details.url)))
    callback({ cancel: !ok })
  })
  printing.setPermissionRequestHandler((contents, permission, callback) => callback(false))
  return printing
}

let printJobs = 0
/** Renders `html` in a hidden window, passes the window to `use`, then closes it. */
async function renderPage<T>(html: string, allowed: string[], use: (window: BrowserWindow) => Promise<T>) {
  const id = `page${++printJobs}`
  const window = new BrowserWindow({
    show: false,
    width: 800,
    height: 1000,
    webPreferences: { session: printSession(), javascript: false, sandbox: true, contextIsolation: true, webgl: false },
  })
  printPages.set(id, { html, contents: window.webContents.id, allowed: new Set(allowed.map(normalizedUrl).filter(Boolean)) })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  try {
    // Resolves once the images have loaded or failed.
    await window.loadURL(`${PRINT_SCHEME}://${id}/`)
    return await use(window)
  } finally {
    printPages.delete(id)
    window.destroy()
  }
}

// US Letter in countries that use it, A4 elsewhere; the print dialog can override.
const paper = () => (['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE'].includes(app.getLocaleCountryCode()) ? 'Letter' : 'A4')
export const pdf = (html: string, allowed: string[]) => renderPage(html, allowed, (window) => window.webContents.printToPDF({ pageSize: paper(), printBackground: true }))

/** Shows the print dialog for the page, then closes the hidden window. */
export function print(html: string, allowed: string[]) {
  return renderPage(html, allowed, (window) => new Promise((resolve) => window.webContents.print({ printBackground: true }, resolve)))
}

/** For demos, where no dialog may show: writes what would be printed as a PDF into DISPATCH_PRINT_TO. */
export async function printToFolder(html: string, allowed: string[], title: string) {
  const folder = (process.env.DISPATCH_PRINT_TO as string)
  mkdirSync(folder, { recursive: true })
  const name = (n: number) => join(folder, `Printed ${basename(title).replace(/[/:]/g, ' ')}${n > 1 ? ` ${n}` : ''}.pdf`)
  let n = 1
  while (existsSync(name(n))) n++
  writeFileSync(name(n), await pdf(html, allowed))
}

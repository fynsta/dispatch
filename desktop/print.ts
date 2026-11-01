import { app, BrowserWindow, session } from 'electron'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

// A page to print, as the UI makes it (print.ts), renders in a window that never shows, in a session of its own: without
// scripts, its document served by its own scheme, and loading from the web only the addresses it allows, those of mail
// whose images are shown. Nothing it does can navigate it elsewhere.
const PRINT_SCHEME = 'dispatch-print'
const printPages: Map<string, { html: string; contents: number; allowed: Set<string | false> }> = new Map()
const normal = (url: string) => URL.canParse(url) && new URL(url).href
let printing: Electron.Session | undefined
function printSession() {
  if (printing) return printing
  printing = session.fromPartition('dispatch-print')
  printing.protocol.handle(PRINT_SCHEME, (request) => {
    const html = printPages.get(new URL(request.url).hostname)?.html ?? ''
    // As the page itself says, but it cannot be talked out of: no scripts, frames or plugins.
    const policy = "default-src 'none'; img-src data: blob: http: https:; style-src 'unsafe-inline' http: https:; font-src data: http: https:"
    return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': policy } })
  })
  printing.webRequest.onBeforeRequest((details, callback) => {
    const page = [...printPages.values()].find((p) => p.contents === details.webContentsId)
    const ok = new RegExp(`^(${PRINT_SCHEME}|data|blob):`).test(details.url) || Boolean(page?.allowed.has(normal(details.url)))
    callback({ cancel: !ok })
  })
  printing.setPermissionRequestHandler((contents, permission, callback) => callback(false))
  return printing
}

let printJobs = 0
/**
 * Renders `html` out of sight and hands its window to `use`, closing it after.
 */
async function renderPage<T>(html: string, allowed: string[], use: (window: BrowserWindow) => Promise<T>) {
  const id = `page${++printJobs}`
  const window = new BrowserWindow({
    show: false,
    width: 800,
    height: 1000,
    webPreferences: { session: printSession(), javascript: false, sandbox: true, contextIsolation: true, webgl: false },
  })
  printPages.set(id, { html, contents: window.webContents.id, allowed: new Set(allowed.map(normal).filter(Boolean)) })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  try {
    // Loading ends once its images have, or failed to.
    await window.loadURL(`${PRINT_SCHEME}://${id}/`)
    return await use(window)
  } finally {
    printPages.delete(id)
    window.destroy()
  }
}

// Letter where it is the paper, A4 elsewhere; the print dialog can choose another.
const paper = () => (['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE'].includes(app.getLocaleCountryCode()) ? 'Letter' : 'A4')
export const pdf = (html: string, allowed: string[]) => renderPage(html, allowed, (window) => window.webContents.printToPDF({ pageSize: paper(), printBackground: true }))

/**
 * Shows the print dialog for the page; the window goes once it is done with.
 */
export function print(html: string, allowed: string[]) {
  return renderPage(html, allowed, (window) => new Promise((resolve) => window.webContents.print({ printBackground: true }, resolve)))
}

/**
 * For demos, where no dialog may show: printing writes what it would print to DISPATCH_PRINT_TO, as a PDF.
 */
export async function printToFolder(html: string, allowed: string[], title: string) {
  const folder = (process.env.DISPATCH_PRINT_TO as string)
  mkdirSync(folder, { recursive: true })
  const name = (n: number) => join(folder, `Printed ${basename(title).replace(/[/:]/g, ' ')}${n > 1 ? ` ${n}` : ''}.pdf`)
  let n = 1
  while (existsSync(name(n))) n++
  writeFileSync(name(n), await pdf(html, allowed))
}

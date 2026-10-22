// Loaded with node --import before backend.mjs: Dispatch's server with the stand-ins its tests use, Electron's
// (test/electron.js) and IMAP hosts in memory (test/fake-imap.js), which can be Gmail's and Outlook's, as Dovecot can't, and an SMTP host that
// takes anything (nodemailer.mjs).
import { register } from 'node:module'

const stand = { electron: '../../../test/electron.js', imapflow: '../../../test/fake-imap.js', nodemailer: './nodemailer.mjs' }
register(
  `data:text/javascript,${encodeURIComponent(`
    const stand = ${JSON.stringify(Object.fromEntries(Object.entries(stand).map(([name, path]) => [name, new URL(path, import.meta.url).href])))}
    export async function resolve(specifier, context, next) {
      return stand[specifier] ? { url: stand[specifier], shortCircuit: true } : next(specifier, context)
    }
  `)}`,
)

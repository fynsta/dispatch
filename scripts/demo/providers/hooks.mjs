// Loaded with node --import before backend.mjs: Dispatch's server with the stand-ins its tests use, IMAP hosts in memory
// (test/fake-imap.ts), which can be Gmail's and Outlook's, as Dovecot can't, and an SMTP host that takes anything
// (nodemailer.mjs).
import { register } from 'node:module'

const stand = { imapflow: '../../../test/fake-imap.ts', nodemailer: './nodemailer.mjs' }
register(
  `data:text/javascript,${encodeURIComponent(`
    const stand = ${JSON.stringify(Object.fromEntries(Object.entries(stand).map(([name, path]) => [name, new URL(path, import.meta.url).href])))}
    export async function resolve(specifier, context, next) {
      return stand[specifier] ? { url: stand[specifier], shortCircuit: true } : next(specifier, context)
    }
  `)}`,
)

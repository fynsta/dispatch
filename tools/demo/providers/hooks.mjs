import { register } from 'node:module'

const stand = { imapflow: './imapflow.mjs', nodemailer: './nodemailer.mjs' }
register(
  `data:text/javascript,${encodeURIComponent(`
    const stand = ${JSON.stringify(Object.fromEntries(Object.entries(stand).map(([name, path]) => [name, new URL(path, import.meta.url).href])))}
    export async function resolve(specifier, context, next) {
      return stand[specifier] ? { url: stand[specifier], shortCircuit: true } : next(specifier, context)
    }
  `)}`,
)

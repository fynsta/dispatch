// Apple's translation for a demo, which never asks this Mac's: the file test/fake-translate.ts answers from in the helper's
// place, made from the seed's `translate`, { languages, missing, replies: [{ when, text }] }; without it, a few languages
// and every text marked with the language it goes into. Run by run.sh: node translate.mjs <seed> <file>.
import { readFileSync } from 'node:fs'
import { translateFile } from '../../test/fake-translate.ts'

const [seedFile, file] = process.argv.slice(2)
translateFile(file, (seedFile && JSON.parse(readFileSync(seedFile, 'utf8')).translate) || {})

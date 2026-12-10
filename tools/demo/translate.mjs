import { readFileSync } from 'node:fs'
import { translateFile } from '../../test/fake-translate.ts'

const [seedFile, file] = process.argv.slice(2)
translateFile(file, (seedFile && JSON.parse(readFileSync(seedFile, 'utf8')).translate) || {})

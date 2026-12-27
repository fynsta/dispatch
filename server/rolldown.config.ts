export default {
  input: { standalone: 'server/standalone.ts', fileTextWorker: 'server/mail/fileTextWorker.ts' },
  platform: 'node',
  output: { dir: 'dist/server', format: 'esm', cleanDir: true },
}

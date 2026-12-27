export default [
  {
    input: { main: 'main.ts', process: 'server/process.ts', fileTextWorker: 'server/mail/fileTextWorker.ts' },
    platform: 'node',
    external: ['electron'],
    output: { dir: 'dist/main', format: 'esm', cleanDir: true },
  },
  {
    input: 'server/cli.ts',
    platform: 'node',
    output: { file: 'dist/cli/cli.js', format: 'esm' },
  },
]

// The server on a server of its own, bundled for the Docker image: standalone.ts and only the code it runs from its
// dependencies. `npx rolldown -c server/rolldown.config.ts` writes dist/server/.
export default {
  input: 'server/standalone.ts',
  platform: 'node',
  output: { dir: 'dist/server', format: 'esm', cleanDir: true },
}

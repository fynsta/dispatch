// The server on a server of its own, bundled for the Docker image: standalone.js and only the code it runs from its
// dependencies. `npx rolldown -c server/rolldown.config.js` writes dist/server/.
export default {
  input: 'server/standalone.js',
  platform: 'node',
  output: { dir: 'dist/server', format: 'esm', cleanDir: true },
}

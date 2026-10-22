// The server on a server of its own, bundled for the Docker image: standalone.js and only the code it runs from its
// dependencies, with Electron taken from no-electron.js. `npx rolldown -c server/rolldown.config.js` writes dist/server/.
import { fileURLToPath } from 'node:url'

export default {
  input: 'server/standalone.js',
  platform: 'node',
  resolve: { alias: { electron: fileURLToPath(new URL('./no-electron.js', import.meta.url)) } },
  output: { dir: 'dist/server', format: 'esm', cleanDir: true },
}

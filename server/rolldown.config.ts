// Bundles the standalone server for the Docker image: standalone.ts plus only the dependency code it uses.
// `npx rolldown -c server/rolldown.config.ts` writes dist/server/.
export default {
  input: 'server/standalone.ts',
  platform: 'node',
  output: { dir: 'dist/server', format: 'esm', cleanDir: true },
}

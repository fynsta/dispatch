const { defineConfig } = require("eslint/config");
const raycastConfig = require("@raycast/eslint-config");

// The tests run with the app's own (vitest.config.ts), against its server.
module.exports = defineConfig([...raycastConfig, { ignores: ["src/**/*.test.ts"] }]);

import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsconfigPaths({ projects: ["./tsconfig.base.json"] })],
  resolve: {
    alias: {
      // Web modules under test mark themselves server-only. The marker package
      // ships with the web app, not the root, and its build-time guard is not
      // what these tests exercise.
      "server-only": fileURLToPath(new URL("./tests/shims/server-only.ts", import.meta.url)),
      // React lives with the web app, not at the root. The delivery screen
      // tests render real components with `react-dom/server`, so both are
      // resolved from where they are actually installed rather than being
      // added as root dependencies nothing else would use.
      react: fileURLToPath(new URL("./apps/web/node_modules/react", import.meta.url)),
      "react-dom/server": fileURLToPath(
        new URL("./apps/web/node_modules/react-dom/server.js", import.meta.url),
      ),
      "react-dom": fileURLToPath(new URL("./apps/web/node_modules/react-dom", import.meta.url)),
    },
  },
  // The web app's tsconfig sets `jsx: preserve`, because Next does its own
  // transform. Vitest has no Next in front of it, so JSX is compiled here
  // instead — otherwise a component test fails as a syntax error rather than
  // as a test.
  oxc: {
    jsx: { runtime: "automatic", importSource: "react" },
  },
  test: {
    globals: true,
    environment: "node",
    // `*.manual.ts` suites read external inputs (a repository on disk, a
    // screenshot directory) and only run when asked for explicitly.
    include: process.env.PROCLI_MANUAL_TESTS ? ["tests/**/*.manual.ts"] : ["tests/**/*.test.ts"],
    testTimeout: 15000,
  },
});

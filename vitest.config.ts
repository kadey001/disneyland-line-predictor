import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Root Vitest workspace: one `npm test` runs the web app's unit tests and the
// shared package's sensing suites (see docs/testing-plan.md, Phase 1).
export default defineConfig({
    test: {
        projects: [
            {
                resolve: {
                    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
                },
                test: {
                    name: "web",
                    // Hook and component tests opt into jsdom with a
                    // `// @vitest-environment jsdom` comment at the top of the file.
                    environment: "node",
                    include: ["src/**/*.test.{ts,tsx}"],
                },
            },
            {
                test: {
                    name: "shared",
                    root: "./packages/shared",
                    environment: "node",
                    include: ["src/**/*.test.ts"],
                },
            },
        ],
    },
});

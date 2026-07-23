import { defineConfig } from "vitest/config";

// Root Vitest workspace: one `npm test` runs the web app's unit tests and the
// shared package's sensing suites (see docs/testing-plan.md, Phase 1).
export default defineConfig({
    test: {
        projects: [
            {
                test: {
                    name: "web",
                    environment: "node",
                    include: ["src/**/*.test.ts"],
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

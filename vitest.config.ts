import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.ts"],
    setupFiles: ["packages/extension/test/setup.ts"],
    testTimeout: 30_000,
  },
});

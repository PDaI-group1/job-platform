import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
    // Database tests share one test database (and the simulated worker takes
    // the oldest pending CV), so test files run one after another.
    fileParallelism: false,
  },
});

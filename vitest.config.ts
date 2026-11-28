import { defineConfig } from "vitest/config";

export default defineConfig({
  define: {
    __XCB_PROD__: "false",
    __XCB_FIREFOX__: "false",
  },
  test: {
    environment: "happy-dom",
    include: ["test/**/*.test.ts", "scripts/test/**/*.test.mjs"],
  },
});

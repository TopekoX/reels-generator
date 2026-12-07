import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["{src,scripts,core,db,tests}/**/*.test.ts"] },
});

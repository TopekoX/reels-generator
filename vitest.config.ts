import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["{src,scripts,core,db,adapters,worker,cli,tests}/**/*.test.ts"] },
});

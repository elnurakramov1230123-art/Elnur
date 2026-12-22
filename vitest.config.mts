import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: { setupFiles: ["tests/setup.ts"], fileParallelism: false, testTimeout: 30_000, hookTimeout: 60_000 },
});

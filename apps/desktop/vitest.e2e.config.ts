import { defineConfig } from "vitest/config";

export default defineConfig({ test: { include: ["test/*.e2e.ts"], testTimeout: 20_000, bail: 1 } });

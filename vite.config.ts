import { defineConfig } from "vitest/config";

// GitHub Pages serves the site under /<repo>/. Pass it via VITE_BASE (e.g. VITE_BASE=/vrm_muscles/).
export default defineConfig({
  base: process.env.VITE_BASE ?? "/",
  test: {
    include: ["tests/**/*.test.ts"],
  },
});

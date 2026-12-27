import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// GitHub Pages serves the site under /<repo>/. Pass it via VITE_BASE (e.g. VITE_BASE=/vrm_muscles/).
export default defineConfig({
  base: process.env.VITE_BASE ?? "/",
  build: {
    // pages sharing src/main.ts (the standard demo and the lowerarm_twist / thumb3dof experiments), and the box man / posing / faceanchor demos
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        lowerarm_twist: fileURLToPath(new URL("./lowerarm_twist.html", import.meta.url)),
        thumb3dof: fileURLToPath(new URL("./thumb3dof.html", import.meta.url)),
        boxman: fileURLToPath(new URL("./boxman.html", import.meta.url)),
        posing: fileURLToPath(new URL("./posing.html", import.meta.url)),
        faceanchor: fileURLToPath(new URL("./faceanchor.html", import.meta.url)),
      },
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
  },
});

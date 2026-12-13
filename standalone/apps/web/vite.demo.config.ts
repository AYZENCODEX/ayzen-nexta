import path from "path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * Demo build: one static bundle that mounts the real Nexta page with fixture
 * data (src/demo/main.tsx). Separate from vite.config.ts so the app build is
 * untouched. `pnpm demo:build` -> dist-demo/demo.html
 */
export default defineConfig({
  root: path.resolve(import.meta.dirname),
  base: "./",
  plugins: [react()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
    dedupe: ["react", "react-dom"],
  },
  build: {
    outDir: path.resolve(import.meta.dirname, "dist-demo"),
    emptyOutDir: true,
    rollupOptions: { input: path.resolve(import.meta.dirname, "demo.html") },
  },
  server: { port: 8099, host: "127.0.0.1" },
});

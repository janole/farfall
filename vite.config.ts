import { defineConfig } from "vite";

import { checkTurn } from "./tools/check-turn.mjs";

// Relative paths, so the same dist/ works at any subpath (GitHub Pages serves it at /farfall/).
// The planet worker imports shared modules, so it is bundled as an ES module worker.
export default defineConfig({
    base: "./",
    // Scanning nested worktrees can split Three.js and its shader state across two installs.
    optimizeDeps: { entries: ["index.html"] },
    // size:check reports the size of the whole of dist/, so the per-chunk warning is only noise.
    build: { target: "es2022", modulePreload: { polyfill: false }, chunkSizeWarningLimit: 1024 },
    worker: { format: "es" },
    plugins: [checkTurn()],
});

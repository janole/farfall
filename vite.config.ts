import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Browsers refuse module scripts loaded from file:// URLs, so the build inlines the scripts
// and stylesheet into one dist/index.html that still opens with a double-click.
export default defineConfig({
    base: "./",
    plugins: [viteSingleFile()],
    build: { target: "es2022", modulePreload: { polyfill: false } },
});

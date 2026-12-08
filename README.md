# Farfall

A 3D sci-fi flight simulator for the browser: fly a ship through deep space and down to the surface of a planet.

This is the world-frame test: the 600 km planet at real scale, a box for a ship and marker boxes from 5 m to 1,000 km away, to prove that one frame can hold all of them. There is nothing to fly yet.

| Key | Does |
| --- | --- |
| 1–5 | Jump between 2 m, 100 m, 10 km, 100 km and 2,000 km above the ground |
| Arrow keys | Turn the camera |

Open `dist/index.html` directly in a desktop browser. It is one self-contained file: everything is made in code and it runs offline. Build it once with `pnpm install` and `pnpm run build`.

## Working on the game

The sources are strict TypeScript modules under `src/`, built with [Vite](https://vite.dev). There is no game engine: [three.js](https://threejs.org) is the renderer, drawing with WebGPU where the browser has it and WebGL 2 where it doesn't. Add `?renderer=webgl` to the page's address to force WebGL 2.

- Node 22 or newer and [pnpm](https://pnpm.io) (pinned in `package.json`; `corepack enable` picks it up). Run `pnpm install` once, then `pnpm exec playwright install chromium` for the browser checks.
- `pnpm run dev` starts a local dev server.
- `pnpm run build` writes the playable game to `dist/index.html`, with every script and the stylesheet inlined so it opens from a file. `dist/` is not committed.
- `pnpm run ok` runs what a change must pass: build, type check and lint with fixes. `pnpm run qa` is the same without fixing lint.
- `pnpm run boot:check` opens the built page offline in headless Chromium and fails on page errors or a blank canvas. CI runs it; locally it is run by hand.

`AGENTS.md` holds the rules for changes.

## License

Farfall is licensed under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE) (FSL-1.1-ALv2). Each release becomes available under Apache 2.0 two years after it is published.

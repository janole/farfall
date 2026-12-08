# AGENTS.md

## Quality Gate

Before finishing any code, package metadata or behavior-affecting
change, run:

```bash
pnpm run ok  # => build + typecheck + lint:fix + test
```

`pnpm run qa` is the same without `--fix`. `pnpm run test` runs the Node
tests in `test/` without a browser: the planet's heights are deterministic,
neighbouring patches meet on their shared edge, and the quadtree's levels
stay within the patch budget.

The checks against the built game in a headless browser are **manual**, not
part of the gate: they render in software and heat the machine. Run them only
when a change touches what they cover, one at a time, once near the end
rather than while iterating, and not in parallel with other sessions' checks:

- `pnpm run test:browser` - every browser check together.
- `boot:check` - when a change touches startup, the renderer setup, the page
  or the build. It opens the built page offline on the default backend and
  on the forced WebGL 2 fallback.
- `descent:check` - when a change touches the flight model, the planet, its
  worker, the camera or the `window.farfall` hooks. It flies from 2,000 km
  down to 50 m on WebGL 2 and fails on page errors, a state that is not a
  number, a hole in the ground, patches or triangles over the budget, or a
  ground point ahead of the resting ship moving more than half a pixel. It
  takes a few minutes.

They need Chromium once: `pnpm exec playwright install chromium`. CI runs
`pnpm run qa:ci`, which is `qa` plus `test:browser`. Headless Chromium has no
WebGPU here, so the checks cover the WebGL 2 fallback; look at WebGPU in a
real browser. For a look, prefer a screenshot of the built `dist/index.html`
in a real browser.

For documentation-only changes, do not run the full gate by default.

## Project Overview

Farfall is one browser game in a single root package, not a workspace:

- `src/` - strict TypeScript modules.
- `index.html`, `style.css` - the source page; it only runs through Vite.
- `tools/` - Node scripts for the checks, run against the built game.
- `test/` - Node tests of the pure modules, part of the gate.

## Ground Rules

- **Keep the double-click launch.** `pnpm run build` must produce one
  self-contained `dist/index.html` that opens from a file with networking off.
- **Three.js as the renderer, no game engine.** It is used through
  `three/webgpu` (`WebGPURenderer`, node materials, TSL for shaders), which
  draws with WebGPU and falls back to WebGL 2. Everything must work on both;
  `?renderer=webgl` forces the fallback. The game loop, world, flight model
  and checks are ours. No other runtime dependencies (no physics engine)
  without the operator's say.
- Everything is made in code: no model, image or audio files, system fonts,
  no network dependencies.
- The canvas fills the window at the display's resolution, capped at two
  device pixels per CSS pixel.
- Only `src/renderer.ts` talks to the GPU and owns the camera's projection.
- Modules share nothing through globals; `window.farfall` exists only for
  the checks in `tools/`.

## Working Agreement

While the flight spike runs, changes go straight to `main`, with no branch
and no pull request. Pull requests come back once the spike has ended and
the game's scope is chosen.

- Work in the main checkout on `main`, one piece of work at a time. Start
  from a clean tree and `git pull --ff-only`.
- One commit per piece of work, holding only its files. The subject says
  what the change covers; the body says what was checked.
- Run `pnpm run ok` before the commit, then push. If the push is refused
  because `main` moved, `git pull --rebase`, rerun `pnpm run ok` and push
  again. Never force-push.
- Keep mechanical reformatting in its own commit, apart from hand-written
  changes.
- Check each change in the built game in a browser, not just with the gate.
- Run the manual browser checks that the change calls for (see Quality Gate)
  once, near the end, rather than while iterating, and say in the commit
  message which ones ran.

## Architecture Guardrails

- Keep modules small and explicit. No speculative abstractions — unless the
  user explicitly asks for one (e.g. "extract this into a primitive", "make
  this reusable"). User intent overrides this default.
- Drawing code and materials ask the palette for a role, never a literal
  colour.

## Style

- TypeScript strict mode is authoritative.
- Follow the existing ESLint/style rules: Allman braces, sorted single-line
  imports, separate type imports, 4-space indent, double quotes, semicolons
  and trailing commas on multiline.
- Keep the explicit `.ts` import paths; Vite and `allowImportingTsExtensions`
  rely on them.
- Prefer explicit, small functions over speculative abstractions.
- Add a one-liner JSDoc comment (`/** ... */`) to every exported function, type,
  and class — skip only when the name alone is unambiguous (e.g. `isRecord`).
- Keep comments concise and focused on non-obvious intent. Use the
  `clean-comments` skill to prune comments that merely restate the code — it
  keeps intent and TODOs, tightens overstated comments to a concise line,
  treats JSDoc on exports as tooling surface, and flags comments that
  contradict the code as defects to investigate.
- Do not leave dead code (unused functions, unreachable branches). If a helper
  isn't called, remove it.
- Do not rewrite existing code for style. Only touch code that is directly
  required by the task.
- Do **not** remove TODO comments unless they are implemented or fixed.
- Do **not** remove unrelated uncommented code.

## Documentation

Each doc has one audience and one job. Put a fact in exactly one place:

- `README.md` - the front door: pitch, controls table, how to run it. Keep it
  to about one screen. Never describe modules in it.
- `docs/ARCHITECTURE.md` - one line per `src/` module, the frame loop and the
  invariants. Create it when the first real modules land.
- The code - rationale and per-module detail live in the module's header
  comment and the one-line JSDoc on its exports, not in a doc.

Per change, update only what it touches: a new or changed control is one row
in the README controls table; a new command or check goes into this file's
Quality Gate. Rewrite instead of appending.

Keep committed docs self-contained. A reader should not need private plans,
local notes, or another repository to understand the rationale.

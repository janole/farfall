# AGENTS.md

## Quality Gate

Before finishing any code, package metadata or behavior-affecting
change, run:

```bash
pnpm run ok  # => build + size:check + typecheck + lint:fix + test
```

`pnpm run qa` is the same without `--fix`. `size:check` gzips every file in
`dist/` and prints the total and the largest files; it never fails. `pnpm run test` runs the Node
tests in `test/` without a browser: every planet's heights follow from its
seed alone, patches of different planets never share a key, the reference
body hands over once each way just past the halfway point, neighbouring
patches meet on their shared edge, no site stands in a crevasse or a lava channel, a point keeps its colour from level to
level close up, its normals follow the ground, the ground never dips below
the sea, the quadtree's levels stay within the patch budget near every planet, the speed limit brings
the trip between planets to about two minutes, and assisted flight banks to
turn, levels when let go and yaws flat without air in the classic style,
flight assist on brings drift to zero and off keeps momentum, the combat
drive holds its cap and its boost cools down, the pitch setting reaches
every device, the combat HUD's lead meets a moving target where a shot
would, its scanner range holds steady and its heat follows the engines, shields take damage before the hull and recharge only after a pause, shots and missiles hit what they fly into and flares draw missiles off, a hot gun locks up, a crash costs by its speed and a destroyed ship comes back,
groups of opponents are the same whatever was asked for before, their pilots chase, hit and flee within the ship's own limits,
every lit settlement has a texel of its own in the night lights' texture, and
the ground levelled for settlements and roads is the same from every patch
and level, with normals that follow it, and roads, street layouts and the
charts they are drawn from are the same whatever was asked for before, and no
two settlements near each other, streets of one settlement or households share a
name or an address, and every settlement has a level landing pad that ship and
patches agree on, and scattered rocks are the same on every visit, stand in the
ground and keep out of water and fields, each climate has its own trees and
undergrowth, layers that grow nowhere on a planet are never asked for there, a tile that finds the store full waits for the next survey,
and the WebGL 2 picker draws exactly the objects its rings call for, and works leave the settlements as they are, stand on level
ground with everything inside the fence, clear of roads and the pad, and are the same
from near and far, stored settings that are old, missing or broken fall back to the defaults, in every look of the HUD a part is redrawn only when what it shows has changed and stays in its box, the boxes keep clear of each other and the typeface has every character, labels at the window's edge make way for each other and for the key prompts, those beside a mark for the instruments, each key prompt shows when it helps and names the key that does it, the arc of a climb or landing shows on the way to and from space but not on flights between towns, places lie on a map sheet at their true distance and direction, at the poles too, a new sheet moves nothing on the map, the ground map on the HUD repaints its picture only when it is visibly stretched, stays as it is until something on it has visibly moved, keeps its way up while the nose is straight up or down and its names while it turns, the map in the pause menu is there only near ground, names places without touching and shows its old picture until the new one is there, shores are at the water's level and roads and pads where the settlements have them, a walker keeps to streamed ground across its tiles, falls with the world's gravity and stops at trunks, steep slopes and where it may not stand, a walk over a planet stands on the ground that is drawn, goes on without a jump when its frame moves and stops at the water and at the ship, and the modules in `src/stillpine/` import nothing from the game, and Jolt only when asked to load it.

**No headless browser locally.** The checks below open the built game in
a headless browser, which has no GPU: it draws on the CPU, takes every core for
minutes and makes the machine unusable. They refuse to start anywhere but on
GitHub's runners. Don't work around that, and don't start a headless browser of
your own, with Playwright or otherwise.

Check in a real browser instead: `pnpm run build && pnpm run preview`, on the
real GPU, with the `window.farfall` hooks. Close the page when done, as a page
left open goes on drawing. When a change touches what one of the checks covers,
look at that by hand, scaled to the change, and say in the PR what you looked at.

- `boot:check` runs in CI on every push and pull request. Don't wait for it; if it goes
  red after a merge, fix it in a follow-up straight away.
- `descent:check`, `travel:check` and `clouds:check` are paused: they take too long for a
  hosted runner as well.

What each covers:

- `boot:check` - when a change touches startup, the renderer setup, the page,
  the pause menu, the key prompts or the build. It opens the built page, served locally with every other
  request blocked, on the default backend and on the forced WebGL 2 fallback. It also
  checks that the pause menu stops the ship and the scene clock and keeps its keys to itself,
  and that the key prompts show at the start and go once used.
- `descent:check` - when a change touches the flight model, the planet, its
  worker, the camera or the `window.farfall` hooks. It flies from 2,000 km
  down to 50 m on WebGL 2 and fails on page errors, a state that is not a
  number, a hole in the ground, patches or triangles over the budget, or a
  ground point ahead of the resting ship moving more than half a pixel. It
  takes a few minutes.
- `travel:check` - when a change touches the speed limit, the reference
  body, several planets at once, or the same as `descent:check`. It flies
  from 50 m above the home planet to 50 m above the desert planet and back
  on WebGL 2, fails as `descent:check` does (jitter measured at each end)
  and when the reference body doesn't hand over exactly once per leg, and
  prints each leg's time.
- `clouds:check` - when a change touches the clouds or the sky; it poses each fixed cloud view
  (`window.farfall.cloudPose`) on WebGL 2 at the start sun and at sunset,
  saves screenshots of the picture and every cloud debug view to `--out
  <dir>` (default a new tmp folder; never commit them), and prints per view
  the frame time with clouds on and off (only indicative in software) and
  the jump where the volume fades into the painted far clouds (30 to 50 km), the sky/ground alpha difference along
  silhouettes, the deck's luminance spread from `tops` and the ghosting
  while flying through `descent` and while hovering at `under`, `tops` and
  `ground` as the clouds move: frame to frame, and the last moving frame
  against the settled picture. Every picture is taken after the clouds'
  history has settled. It fails only on page errors and takes
  about a quarter of an hour.

CI runs `pnpm run qa:ci`, which is `qa` plus `boot:check` (the qa build is reused).

For documentation-only changes, do not run the full gate by default.

## Project Overview

Farfall is one browser game in a single root package, not a workspace:

- `src/` - strict TypeScript modules.
- `index.html`, `style.css` - the source page; it only runs through Vite.
- `tools/` - Node scripts for the checks, run against the built game.
- `test/` - Node tests of the pure modules, part of the gate.

## Ground Rules

- **The experience wins over realism.** When they pull apart, choose what
  looks better, runs faster or plays better over what is physically or
  naturally correct, within the hard limits: the frame and GPU budgets,
  both renderers, everything made in code but for the exceptions below. Use physical models where they
  make things consistent (sky and ground agree, nothing jumps), not for
  their own sake.
- **A static site, sized for playability.** `pnpm run build` writes a
  static site to `dist/` with relative paths that works from any subpath
  (GitHub Pages serves it at `/farfall/`). It requests nothing but its own
  files. There is no fixed size cap: `dist/` may grow when that makes a
  better game, as long as it still starts quickly. Say in the PR when a
  change grows the gzipped total from `size:check` noticeably.
- **Three.js as the renderer, no game engine.** It is used through
  `three/webgpu` (`WebGPURenderer`, node materials, TSL for shaders), which
  draws with WebGPU and falls back to WebGL 2. Everything must work on both;
  `?renderer=webgl` forces the fallback. The game loop, world, flight model
  and checks are ours. There is one exception: walking, and later driving,
  use Jolt Physics (`jolt-physics`), shared with Stillpine. It is fetched
  only when it is needed, never at the start, and flight stays our own. No
  other runtime dependencies without the operator's say.
- Everything is made in code: no model, image or audio files, no network
  dependencies. There are two exceptions. The typefaces of the HUD's looks are
  small subsets in `src/fonts/` under a free licence that ships with them, loaded
  only for the chosen look, with system fonts until then. Surfaces may use
  scans under CC0, kept small and without colour, which comes from the palette:
  they load after the start, a script in `tools/` rebuilds them, and the
  game looks complete without them.
- The canvas fills the window at the display's resolution, capped at two
  device pixels per CSS pixel, or at the player's own lower limit.
- Only `src/renderer.ts` talks to the GPU and owns the camera's projection.
- Modules share nothing through globals; `window.farfall` exists only for
  the checks in `tools/`.

## Working Agreement

- Every change lands through a pull request against `main`. Branch from a
  fresh `origin/main`, ideally in a worktree of its own. Hand-made branches
  use the house prefixes (`feat/…`, `fix/…`, `refactor/…`, `chore/…`,
  `docs/…`); an agent workspace keeps the `agent/…` branch it was created
  with. One branch per change: never open a second one for the same work.
- Write the PR body from `.github/PULL_REQUEST_TEMPLATE.md`; `gh pr create
  --body-file` skips the template, so load it deliberately. Open PRs as
  ready, not drafts.
- Agents do the whole loop themselves with plain `gh`, under the owner's
  login: `gh pr create`, then `gh pr merge <n> --squash`. No review or
  approval step, no bot account, and no generic PR skill (such as
  `open-pr`) whose rules would override these.
- Merge with squash once `pnpm run ok` has passed locally; don't wait for CI.
  The squash commit on `main` takes the PR title as its subject and the PR
  body as its message, so name what the change covers in the title and keep
  the body accurate up to the merge. GitHub deletes the head branch on merge.
- If the branch falls behind `main`, merge `main` into it. Never rebase a
  pushed branch, never force-push, never push to `main` directly.
- Keep mechanical reformatting in its own PR, apart from hand-written changes.
- Check each change in the built game in a browser, on WebGPU and with
  `?renderer=webgl`, not just with the gate.
- Run `pnpm run ok` before every PR. The headless browser checks don't run
  locally (see Quality Gate).

## Architecture Guardrails

- **Abstract early where it carries weight.** The game is still laying down
  its architecture, so name the concepts it is made of and give them
  interfaces now: a seam that a second implementation, a test or a switch
  will use is worth more than the lines saved by inlining it. Extract a
  shared primitive as soon as two places want it, not at the third. Avoid
  the other failure too: layers, registries or options with nothing behind
  them, and generality that makes the one real case harder to read. Keep
  modules small and explicit either way.
- **Features are modules.** Each feature (a terrain layer such as lakes,
  clouds, bloom, traffic, guidance, …) lives in modules whose names and
  header comments say what they own, grouped under the feature in
  `docs/ARCHITECTURE.md`, so it can be found, removed, replaced or switched
  off:
  - It enters the game at one seam: a plain interface its host calls (the
    frame loop, the ground's height layers, the screen passes), wired in one
    place. Nothing else imports its internals. A seam is an interface and a
    wiring line, not a plugin system.
  - It can be switched off with one flag. The switches live in one module
    (`src/features.ts`, created with the first one) and a URL parameter
    overrides them for comparisons; the game and the gate still work with
    the feature off.
  - A replacement implements the same seam. While two versions compete,
    both may ship behind the flag so they can be compared side by side; then
    the loser is deleted.
  - A feature split between the worker and the shader (`src/terrain.ts` and
    `src/relief.ts`) is one feature: both halves sit behind the same layer
    and switch together. Hot per-sample loops read their switches once per
    build or patch, not per sample.
  - Existing code moves onto seams one subsystem at a time, in its own PR;
    new features start on one.
- Drawing code and materials ask the palette for a role, never a literal
  colour.

## Style

- TypeScript strict mode is authoritative.
- Follow the existing ESLint/style rules: Allman braces, sorted single-line
  imports, separate type imports, 4-space indent, double quotes, semicolons
  and trailing commas on multiline.
- Keep the explicit `.ts` import paths; Vite and `allowImportingTsExtensions`
  rely on them.
- Prefer explicit, small functions and named interfaces; see Architecture
  Guardrails for when to abstract.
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
- `docs/ARCHITECTURE.md` - one line per `src/` module, grouped by feature, the
  frame loop and the invariants. Create it when the first real modules land.
- The code - rationale and per-module detail live in the module's header
  comment and the one-line JSDoc on its exports, not in a doc.

Per change, update only what it touches: a new or changed control is one row
in the README controls table; a new command or check goes into this file's
Quality Gate. Rewrite instead of appending.

Keep committed docs self-contained. A reader should not need private plans,
local notes, or another repository to understand the rationale.

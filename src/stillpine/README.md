# Modules from Stillpine

Trees, forest floor, water, the pause menu, the HUD's pen and the walker with its physics made for [Stillpine](https://github.com/janole/stillpine), a walk
through a Finnish forest, taken at commit `fdea748` (2026-12), the menu
and the pen at `7853cb1`, the walker and the physics at `f761a75`. Same owner, same licence
(FSL-1.1-ALv2).

They are on their way to being a library of their own, so this folder follows two rules, which
`test/stillpine.test.mjs` checks:

- Nothing in here imports from the rest of the game. A module gets what it needs, such as the
  clock, a place on the ground, colours or the sun, as arguments.
- Every module has a row below that says where it came from and what changed, so a fix can go
  either way.

| Module | Stillpine source | Changes here |
| --- | --- | --- |
| `random.ts` | `src/noise.ts` | Only the number generator. |
| `breeze.ts` | `src/breeze.ts`, the wave in `src/floor.ts` | The wave is a function of its own, for trees as well. |
| `tree-shape.ts` | `src/tree-shape.ts` | What set a pine apart from a birch is data (`TreeForm`), so there can be more species; wood and leaves are one mesh; young trees are left out; a third, coarsest level; leaf normals point out of the crown and lean to their own spray's side. |
| `tree-textures.ts` | `src/tree-textures.ts` | The bark's size is an argument; the leaves drawn first in a spray are darker, and broad ones are smaller and looser. |
| `leaf-light.ts` | `src/foliage.ts` | The normal and the light let through are nodes, for objects turned in the shader and meshes with wood in them; the light let through is less yellow. |
| `floor-shape.ts` | `src/floor-shape.ts` | Only grass and bilberry; blades per clump are an argument, and clumps are laid out into patches. |
| `duff.ts` | `duff` and `moss` in `src/floor.ts` | Takes the place, the wetness and the colours as arguments and gives back a colour and a slope; fallen broad leaves are new; both maps are layers of one texture. |
| `spectrum.ts` | `src/spectrum.ts` | Without the hand-placed waves it replaced. |
| `ripples.ts` | `src/ripples.ts` | Takes the pixel's footprint instead of asking for derivatives, so it can run inside a branch. |
| `water-optics.ts` | `src/water-optics.ts`, `src/water.ts` | Works on a known depth and gives back its parts, for a lit material to put together. |
| `menu.ts` | `src/menu.ts`, styles from `menu.css` | Works from a gamepad too (`press`); keeps its keys from the page behind it; an entry can be left out, take keys and learn that its panel goes; lengths are in units the styles scale with the window; without the plates of Stillpine's sign look. |
| `menu-rows.ts` | `src/menu-rows.ts` | None. |
| `hud-pen.ts` | `src/hud-pen.ts` | The colours' roles, the dark edge's colour and the line ends come with the style, and the typeface is a list; fills have an edge as well; the edge keeps its thickness at any scale; text is centred on its height; can draw turned; without the fade. The glow has fewer strokes, only where asked and in another colour if asked, large figures and texts that stay the same are pictures painted once, lines can be paths kept from earlier frames, texts are measured once, the drawing places the pen, which remembers where, text takes the plain weight unless asked, and there are plates and a soft shade. |
| `hud-canvas.ts` | `src/hud-canvas.ts` | Other limits on the scale. |
| `pointer-lock.ts` | `src/pointer-lock.ts` | None. |
| `gait.ts`, `head.ts`, `walker.ts`, `character.ts` | the same in `src/` | Identical. |
| `physics.ts`, `solids.ts`, `jolt.ts` | the same in `src/` | Identical. |
| `water-surface.ts` | `spectrumNormal`, `waterColour` and `reflectedSkyWeight` in `src/lake.ts` | As `ripples.ts`; waves can be scaled up for open sea, and the bank's height is an argument. |

The identical ones stay that way: a change is made in Stillpine first and the file copied here, with
its test (`gait`, `head` and `any-ground`, which differ only in the path they import from). What only
this game needs is passed in: a `Ground`, gravity, ground tiles, solids and object layers. `jolt.ts`
fetches Jolt when it is called, not with the page.

Stillpine's lake also has a mirror pass, refraction traced through the scene, a moving mesh, reeds,
fish and foam. Those need passes or a flat site of their own and are not here.

The absorption of clear water and the underside return come from Sierra Water by rehan (MIT).

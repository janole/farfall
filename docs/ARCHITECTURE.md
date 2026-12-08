# Architecture

## Modules

- `src/main.ts` - the frame loop, the fixed-step simulation, the HUD and the `window.farfall` handle for the checks, which can hold the loop so only a check steps and draws.
- `src/flight.ts` - the ship's rigid-body flight model: assisted and Newtonian modes, gravity, drag, the height-based speed limit and the ground.
- `src/controls.ts` - keyboard, mouse (pointer lock) and gamepad onto one set of flight axes, plus one-shot actions.
- `src/view.ts` - the chase and cockpit camera.
- `src/ship-model.ts` - the placeholder ship mesh.
- `src/world.ts` - world positions (64-bit, metres, centred on the planet) and the bodies that live at them.
- `src/origin.ts` - the camera's world position and the one mapping from world positions to scene positions.
- `src/renderer.ts` - the GPU backend, the scene, the camera and its projection.
- `src/terrain.ts` - the planet's shape in 64 bits: radius, cube-sphere mapping, seeded height noise, ground colours and the patch builder. No three.js, so it runs in the worker and in Node.
- `src/quadtree.ts` - the per-face quadtrees, the split and merge of levels for a camera position, the horizon test and the patch budget.
- `src/planet-worker.ts` - the worker that builds patches; bundled inline into the page.
- `src/planet.ts` - the planet on screen: culling, requests to the worker, the patch cache, what is drawn, and `groundHeight`.
- `src/scenery.ts` - the rock field and markers to fly over, and the stars.
- `src/sky.ts` - the sun, its light and disc, and the atmosphere in TSL: the sky shell and the haze every lit object gets through the scene's fog node.
- `src/palette.ts` - every colour under a role name.
- `src/clock.ts` - the scene clock.

## Frame

Each animation frame: advance the clock, apply the actions and read the controls, step the flight model in fixed 1/60 s steps, interpolate the ship's pose between the last two steps, place the camera from that pose, refine the planet's quadtrees, request and choose the patches to draw, update the sky's uniforms for the camera, place every body relative to the camera, draw.

## Invariants

- One world unit is one metre. World positions are plain JS numbers and never reach the GPU directly.
- The camera stays at the scene's origin and only rotates. Every body's scene position is its world position minus the camera's, subtracted in 64 bits in `src/origin.ts` and nowhere else.
- The simulation only advances in fixed 1/60 s steps; drawing never changes it, so the checks can step it exactly.
- The flight model's ground is `groundHeight` in `src/planet.ts`: the height function the patches are built from, at the deepest level's spacing, so the deepest patches are exactly that ground.
- Planet patches are built only in the worker; the main thread draws a node in place of its children until all four can be drawn, so the ground never shows a hole.
- Patch vertices are relative to the patch's own origin, worked out in 64 bits; the patch is a body like every other object.
- The sky's shaders work in units of the planet's radius; the camera's offsets from the planet and atmosphere spheres are worked out in 64 bits on the CPU. Its uniforms live in the render group, so they reach every material each frame.
- The depth buffer is reversed (32-bit float, near plane 1 m, far plane 10,000 km) on both backends.

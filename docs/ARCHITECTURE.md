# Architecture

## Modules

- `src/main.ts` - the frame loop, the debug keys, the status line and the `window.farfall` handle for the checks.
- `src/world.ts` - world positions (64-bit, metres, centred on the planet) and the bodies that live at them.
- `src/origin.ts` - the camera's world position and the one mapping from world positions to scene positions.
- `src/renderer.ts` - the GPU backend, the scene, the camera and its projection.
- `src/planet.ts` - the planet's radius and its placeholder sphere.
- `src/test-scene.ts` - the real-scale test scene and the view the debug keys move.
- `src/palette.ts` - every colour under a role name.
- `src/clock.ts` - the scene clock.

## Frame

Each animation frame: advance the clock, apply the debug keys to the view, place every body relative to the camera, draw.

## Invariants

- One world unit is one metre. World positions are plain JS numbers and never reach the GPU directly.
- The camera stays at the scene's origin and only rotates. Every body's scene position is its world position minus the camera's, subtracted in 64 bits in `src/origin.ts` and nowhere else.
- The depth buffer is reversed (32-bit float, near plane 1 m, far plane 10,000 km) on both backends.

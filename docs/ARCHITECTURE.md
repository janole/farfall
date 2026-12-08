# Architecture

## Modules

- `src/main.ts` - the frame loop, the fixed-step simulation, the HUD and the `window.farfall` handle for the checks.
- `src/flight.ts` - the ship's rigid-body flight model: assisted and Newtonian modes, gravity, drag, the height-based speed limit and the ground.
- `src/controls.ts` - keyboard, mouse (pointer lock) and gamepad onto one set of flight axes, plus one-shot actions.
- `src/view.ts` - the chase and cockpit camera.
- `src/ship-model.ts` - the placeholder ship mesh.
- `src/world.ts` - world positions (64-bit, metres, centred on the planet) and the bodies that live at them.
- `src/origin.ts` - the camera's world position and the one mapping from world positions to scene positions.
- `src/renderer.ts` - the GPU backend, the scene, the camera and its projection.
- `src/planet.ts` - the planet's radius, its ground height function and its placeholder sphere.
- `src/scenery.ts` - the planet, the rock field and markers to fly over, the stars and the lights.
- `src/palette.ts` - every colour under a role name.
- `src/clock.ts` - the scene clock.

## Frame

Each animation frame: advance the clock, apply the actions and read the controls, step the flight model in fixed 1/60 s steps, interpolate the ship's pose between the last two steps, place the camera from that pose, place every body relative to the camera, draw.

## Invariants

- One world unit is one metre. World positions are plain JS numbers and never reach the GPU directly.
- The camera stays at the scene's origin and only rotates. Every body's scene position is its world position minus the camera's, subtracted in 64 bits in `src/origin.ts` and nowhere else.
- The simulation only advances in fixed 1/60 s steps; drawing never changes it, so the checks can step it exactly.
- The flight model's ground is `groundHeight` in `src/planet.ts`, the same function the planet is drawn from.
- The depth buffer is reversed (32-bit float, near plane 1 m, far plane 10,000 km) on both backends.

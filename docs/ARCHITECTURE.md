# Architecture

## Modules

Grouped by feature, so each feature's modules sit together.

### Core

- `src/main.ts` - the frame loop, the fixed-step simulation, the debug numbers and the `window.farfall` handle for the checks, which can hold the loop so only a check steps and draws.
- `src/clock.ts` - the scene clock.
- `src/world.ts` - world positions (64-bit, metres, centred on the sun) and the scene objects that live at them.
- `src/origin.ts` - the camera's world position and the one mapping from world positions to scene positions.
- `src/system.ts` - the sun and the bodies (home, moon, desert, and with the `outerWorlds` feature an ice, a volcanic and an ocean world and a ringed gas giant with two moons), each a world position, a radius and its parameters, including how its air scatters light; ground heights in the world frame and the choice of reference body.
- `src/renderer.ts` - the GPU backend, the scene, the camera and its projection, and drawing the scene or a screen pass into a target.
- `src/auto-resolution.ts` - finds the resolution the machine keeps up with from the time between frames; shared with Stillpine. Runs in Node.
- `src/warm-up.ts` - compiles the shaders of what comes into view in flight in the background, one at a time and what is in view first, and says when each can be drawn: the grounds, their stand-in and their cross-fades, everything scattered, the works, the traffic's hulls, the gas giant and the ash.
- `src/palette.ts` - every colour under a role name.
- `src/next-task.ts` - gives way to the page's other tasks, at full speed in a background tab too.
- `src/ask-worker.ts` - the main thread's end of a worker that answers questions, for the settlements' names and the maps.
- `src/features.ts` - one on/off switch per feature, overridden by the page's `features` parameter (`?features=-livelyFollow`) for comparisons; workers that read a switch get the parameter as their name.

### Flight

- `src/flight.ts` - the ship's rigid-body flight model: flight assist on (assisted) and off (Newtonian drift with the stick still commanding turn rates), gravity, drag and the ground, all measured from the reference body it picks each step. Assisted mode also banks to turn (in the plane style everywhere, in space against a level the ship carries along; in the classic style only in air), levels the wings near the ground, cushions the sink, climbs over the ground ahead and lands the ship when it is slow and idle just above the ground. A guidance computer can instead give it a velocity, an acceleration and an attitude to fly within the same limits.
- `src/bank.ts` - bank to turn: how much a planet's air carries the ship, the bank the stick asks for, the turn a bank gives, and every tuning value of it in one place. No three.js, so it runs in Node.
- `src/drive.ts` - the cruise and combat drives, the `combatDrive` feature: top speed, per-axis thrusters (main engines strongest, fading to even thrust in thick air) and the boost meter with its cooldown. No three.js, so it runs in Node.
- `src/speed.ts` - the speed limit and thrust by height above the ground, steepening far out so the trip between planets takes about two minutes, and the time to fly to a target at that limit. No three.js, so it runs in Node.
- `src/controls.ts` - keyboard, mouse (pointer lock) and gamepad onto one set of flight axes, plus one-shot actions; on foot the same keys and mouse walk and look.
- `src/preferences.ts` - pitch, steering, the HUD's mode, size, look and map and the resolution, remembered in the browser; `?hud=`, `?hudsize=`, `?look=` and `?pixels=` override four of them for one visit. Runs in Node.
- `src/key-table.ts` - every key and gamepad button in one table: `src/controls.ts` takes its actions from it, the menu lists it and the key prompts take their caps from it.
- `src/view.ts` - the chase and cockpit camera.

### HUD

- `src/hud.ts` - puts the flight HUD together on three canvases: the marks in the world, wiped every frame, and the look's instruments over their backdrop, whose boxes the marks' names and arrows keep off. Changes the look, moves the instruments. Its keys, size and short notices, and its times for the checks.
- `src/hud-marks.ts` - the flight's own marks in the world: horizon and pitch ladder, nose, velocity and the chevrons on traffic. The ladder's numbers give way to the settlements' names.
- `src/hud-flight.ts` - what the flight instruments show, read once per frame from the ship and the body below.
- `src/hud-part.ts` - the seam for instruments with a fixed place: where a part sits, the box it stays in, what it reads and how it draws that.
- `src/hud-instruments.ts` - which instruments each look has, on the canvas and on the backdrop: the one place where a look brings its own.
- `src/hud-layer.ts` - a canvas of instruments: places each one and redraws it only when what it shows, its place or the look has changed, or another one reaching into its box is redrawn; reports the boxes. No page, so it runs in Node.
- `src/hud-motion.ts` - how the instruments sweep in at the start and sway with the ship's own acceleration and turns. No page, so it runs in Node.
- `src/hud-dash.ts` - what the instruments of the hologram, the blend and the rally sign share: place, texts, the heading on a ring, the boost and the minimal HUD's figures.
- `src/hud-hologram.ts` - the hologram's own: speed, altitude, heading and the ship's state as the arcs of one visor.
- `src/hud-blend.ts` - the blend's own: two round dials of segments.
- `src/hud-rally.ts` - the rally sign's own: large figures over flat rulers, states on plates.
- `src/hud-tapes.ts` - the green look's speed and altitude tapes, and where a window has room for them.
- `src/hud-columns.ts` - its throttle and the radar altimeter outside the tapes.
- `src/hud-state.ts` - its lines under the tapes: speed limit, flight state and boost; rate of climb; body and height.
- `src/hud-heading.ts` - its heading strip at the top.
- `src/trip.ts` - when the ship is on a climb to space or a landing, the steps on the way and which it has reached, where the air pressure really peaked, and the moments of liftoff and touchdown. No page, so it runs in Node.
- `src/hud-trip.ts` - draws that as an arc under the heading, which notices and marks' names make way for, and the words at liftoff and touchdown.
- `src/hud-readouts.ts` - its two numbers in the minimal HUD.
- `src/hud-notice.ts` - the part that shows a short notice, also with the HUD off.
- `src/looks.ts` - the four looks as data: a colour for every HUD role, lettering, how marks, scanner and trip arc are drawn and how the menu wears it; loads the chosen look's typeface from `src/fonts/`.
- `src/hud-overlay.ts` - finds the canvases over the picture and fits them to the window.
- `src/frame-times.ts` - mean and slowest main-thread times per frame, for `farfall.hudState()`. Runs in Node.
- `src/hud-modes.ts` - the full, minimal and off modes. No DOM, so it runs in Node.
- `src/stillpine/hud-pen.ts`, `src/stillpine/hud-canvas.ts` - the pen (lines, text, figures and plates with a dark edge and, if the look has one, a glow) and the size of a HUD unit in a window.
- `src/hud-target.ts` - the target on the HUD: a box when it is in view, an arrow at the edge when it is not.
- `src/hud-callouts.ts` - what every mark shares: its brackets, its edge arrow and where its lines go, off the instruments and off each other. No renderer, so it runs in Node.
- `src/hud-lock.ts` - the locked contact on the HUD: a diamond sized to it, or an arrow at the edge, with what the lock is doing, its range, closing and relative speed, kept off the nose mark; with the combat HUD, shield and hull bars, and the ring that closes as the missiles lock on.
- `src/readings.ts` - what the HUD reads, as numbers and text: attitude, closing speed, tape steps, units and the scanner's range. No three.js, so it runs in Node.

#### Combat HUD (the `combatHud` feature)

- `src/hud-scanner.ts` - the 3D scanner in the lower left corner, an instrument of its own: contacts on a tilted disc in the ship's level, on stalks to their height, the locked one boxed, and the settlement or landing pad ahead as a ring, with its name while no ground map shows it.
- `src/hud-status.ts` - the ship's own shields, hull and heat as bars beside the scanner, amber and red at their caution and critical levels, with a warning sign in the looks after the green one; the hologram draws them on its visor.
- `src/hud-lead.ts` - the lead indicator: the pipper where to aim so a shot of the gun in use meets the locked contact, bright when the guns reach it.
- `src/lead.ts` - where a shot at a fixed speed meets a moving target. No three.js, so it runs in Node.
- `src/vitals.ts` - shields, hull and heat as the HUD reads them: heat follows thrust and boost; shields and hull are what the fight leaves of them, or what a check sets.
- `src/target.ts` - the navigation target, its distance and time to arrive.

#### Key prompts (the `keyPrompts` feature)

- `src/prompts.ts` - which keys are worth naming right now and what each prompt says: the click for the mouse, one for the moment (landing, taking off, fighting, following) and the first seconds' flying keys, each until it has been used. No page, so it runs in Node.
- `src/prompt-list.ts` - shows them as a list in the page under the Menu button, touched only when they change, and reports the room it takes, which the marks' names and arrows keep off.

### Pause menu

A modal `<dialog>` with real buttons, styled by `menu.css` in the colours, typeface and shapes of the HUD's look. While it is open the frame loop steps nothing and draws only for a moment after the window has changed size or a setting the picture; `farfall.hold`, for the checks, is separate.

- `src/pause.ts` - the menu's entries, its dress in the HUD's look, what opens it, and pausing: letting go of the mouse and the controls. A new page is one more entry here.
- `src/menu-pages.ts` - the controls and the credits.
- `src/menu-map.ts` - the page with the map of the surroundings (the `menuMap` feature); the rest of it is under [Map](#map).
- `src/menu-settings.ts` - the settings in tabs for flying, HUD and picture. `src/main.ts` hands in how to read and change each one, the same way its key does.
- `src/menu-pad.ts` - the gamepad's buttons as presses in the menu, repeating while a direction is held. No DOM, so it runs in Node.
- `src/stillpine/menu.ts`, `src/stillpine/menu-rows.ts` - the shell (entries, panels, focus, keys) and the rows a page of settings is made of: slider, choice, switch and buttons.

### Ships

- `src/ship-model.ts` - four ships built from lofted hulls, framed canopies, bevelled wings, layered engine housings and lights, batched by finish; ships of one design share their parts and materials.
- `src/ship-paint.ts` - generates the panel and livery atlas in code and fades paint and roughness detail by pixel footprint.
- `src/ship-light.ts` - ship finishes with a Fresnel rim and a shared sky and planet gradient for reflections.

### Combat (the `combat` feature)

`src/combat/combat.ts` is the game's side of it and `src/combat/battle.ts` the fight itself, which knows neither the player nor traffic: whoever takes part is a `Body` with boxes, a pose at the start and end of the step, strength and health. Opponents are more bodies, and fire, launch and drop flares through the same `Battle`. The simulation says what happened as events, and the picture is made from those alone.

- `src/combat/combat.ts` - the player's weapons, collisions, being destroyed and coming back, stepped after the flight model, and what the HUD and the picture take from it. Runs in Node.
- `src/combat/battle.ts` - shots, missiles and flares in flight, what they hit, and ships running into each other. Runs in Node.
- `src/combat/guns.ts` - the laser and the cannon as data, where to point them, when they reach the aim point on their swivels, and the trigger with its heat. Runs in Node.
- `src/combat/missiles.ts` - the seeker, a missile's flight, flares and how these fool it, and the racks that fill up again. Runs in Node.
- `src/combat/damage.ts` - shields before hull, the pause before shields recharge, the strength of every kind of ship and what a crash costs. Runs in Node.
- `src/combat/hulls.ts` - a few boxes per kind of ship, and where a moving point or ball first meets them within a step. Runs in Node.
- `src/combat/targets.ts` - the traffic near enough to be hit, as bodies. Runs in Node.
- `src/combat/drone.ts` - the practice drone: its circle ahead of the ship and how it shoots back. Runs in Node.
- `src/combat/effects.ts` - turns the events of a fight into sparks, fire, smoke, debris, shield flashes and one light, and draws what is in flight.
- `src/combat/effect-look.ts` - the four meshes and the light all of that is drawn with, each filled once a frame, with their shaders in TSL.
- `src/hud-weapons.ts` - the gun in use, the missiles and the flares left, over the ship's bars.
- `src/hud-incoming.ts` - the warning of missiles coming for the ship.

### Opponents (the `opponents` feature)

- `src/opponents/encounters.ts` - where there are groups of pirates and patrols and who is in them, from each planet's seed, found cell by cell round the ship. Runs in Node.
- `src/opponents/pilot.ts` - one pilot's mind: patrol, close in, attack, break off, evade, flank and flee, in three skills, answering with the same stick, throttle and trigger as the player's. Runs in Node.
- `src/opponents/opponents.ts` - wakes the one group near the player and lets it sleep again, flies its ships with the player's flight model, hands out targets, fires their weapons and keeps count of losses. Runs in Node.

### Traffic and following

- `src/routes.ts` - seeded orbits, freight lanes and aircraft circuits sampled at scene time, and courses that something else flies (opponents, shuttles), with their velocity, acceleration and a smoothed frame along the way.
- `src/traffic-roster.ts` - every route that can be met, the practice drone's, the fighters' and the shuttles' among them, and which are away after being destroyed. No three.js drawing, so it runs in Node.
- `src/shuttle-course.ts` - a shuttle's round over one landing pad: gliding in, sinking, standing, rising and climbing away, by scene time alone. Runs in Node.
- `src/shuttles.ts` - gives the works near the ship a shuttle each, the `shuttles` feature.
- `src/traffic.ts` - places nearby traffic, switches distant models to lights and supplies the HUD's contacts, and those a little beyond for the lock.
- `src/traffic-model.ts` - solar arrays, relays and cargo racks alongside the generated ships.
- `src/follow.ts` - the lock on a contact and its states: choosing and cycling it, following, trailing or alongside, handing back on deliberate input and losing it out of range.
- `src/guidance.ts` - flies assisted flight to a station behind or beside a route like a pilot would: a curving approach that settles with a small overshoot, a clear path round the contact, banking and nosing into corrections, a slight lag into turns, staying off the ground, and giving up when it is too fast or can't close.
- `src/wander.ts` - the slow, seeded drift of a followed station round its place, the same on every visit; with guidance's piloted touches, the `livelyFollow` feature.

### Planets and terrain

- `src/terrain.ts` - a planet's shape in 64 bits, relative to its centre: per-planet radius, seed, relief, kind and sea level, cube-sphere mapping, seeded height noise with domain-warped, eroded ridges, lakes in basins above the sea, craters, rifts (canyons, crevasses, lava channels) and dunes per kind, and the patch builder, with the slopes worked out from the noise itself. No three.js, so it runs in the worker and in Node.
- `src/groundwork.ts` - the seam for whoever levels ground: an earthwork's share and height at a point, and how a planet's works change the height, the slopes and the share of natural relief left. No three.js.
- `src/surface.ts` - the climate noise a vertex carries for the ground's colour, the home planet's climate rules shared with the shader and the biome they give at a point, and the level its shading stops getting finer at. No three.js.
- `src/quadtree.ts` - a planet's per-face quadtrees, the split and merge of levels for a camera position, the horizon test and the patch budget.
- `src/planet-worker.ts` - the worker that builds patches, scatter tiles and the squares of ground a walker stands on; bundled as its own file.
- `src/ground-worker.ts` - the main thread's end of that worker: requests out, patches, tiles and squares back to whoever asked.
- `src/soil-types.ts` - what the ground is made of from place to place (the `soilTypes` feature): every planet's four rock types with the colours of their soil and sand, the fields that lay them out and the patches between surface types, the rock type at a point, and where scree and cracked earth lie and keep plants off. The worker, the shader and the scatter share it. No three.js.
- `src/relief.ts` - the height function of `src/terrain.ts` again in TSL, per pixel: it adds the noise octaves, craters, rifts and dunes that lie between what a patch's vertices carry and what a pixel can show.
- `src/ground-colour.ts` - a pixel's colour per kind of body in TSL, from its relief, latitude and climate: seas and lakes tinted by depth, beaches, biomes, snow (`snowyPeaks`) and ice caps on the home planet, grey ground with dark basins and bright craters on the moon, red sand, dunes and banded canyons on the desert planet, ice sheets, crevasses and floes on the ice world, basalt, sulphur and glowing lava on the volcanic one. Rock, soil and sand take the colours of the rock type there, and a list of surface types (bare soil, clay, mud, gravel, scree, cracked earth, rippled sand, rock) gives both the colour and the scans' shares, so the two agree at every height.
- `src/soil.ts` - the grain of the ground, the forest floor and near boulders from ten scanned surfaces (the `scannedSoil` feature), in TSL: one texture array of slope, height and brightness, loaded after the start from `public/soil.webp`, which `tools/pack-soil.sh` makes. Its size grows with the distance, so it shows from the air as well. A pixel reads only the three layers with the largest shares, so more layers cost no more reads.
- `src/crust.ts` - the cracks between plates of floating ice or cooling lava, per pixel in TSL.
- `src/giant.ts` - the gas giant (`outerWorlds`): a sphere of banded cloud and a disc of rings shaded in TSL, each in the other's shadow, and blocks of ice round a camera close to the rings; no quadtree.
- `src/ash.ts` - the columns of ash over the volcanic world's lava (`outerWorlds`), found from its seed near the camera and drawn as the works' smoke is.
- `src/pixel-noise.ts` - value noise with its slope, and the threshold per pixel that one thing dissolves into another by, in TSL.
- `src/ground.ts` - the planets' ground materials in TSL, one per planet: the relief and its colour, value noise below them for grain and bumps, faded by a pixel's footprint, what is laid over it and the light that gives off (`GroundCover`, the settlements' roads, fields and lamps), and water: glossy with a sun glint, sky reflection and foam from afar, `src/water.ts`'s near the camera; and a copy of each that dissolves a patch in or out during a cross-fade.
- `src/planet.ts` - the planets on screen: one set of quadtrees each, culling, requests to the worker (all the ground above the horizon, what is in view first), the patch cache, what is drawn and the cross-fades between patches over the same ground.
- `src/site-frame.ts` - a plane fixed to the ground near the camera, for what moves by its place: waves, wind and the forest floor's texture hold still under a moving camera.
- `src/surroundings.ts` - which way is up, where the sun is and how light the sky is at the camera, in TSL, for whatever stands on the ground.
- `src/stands.ts` - how a forest varies from place to place (`forests`): glades, stands of one age, and the tone of their leaves. The trees and the ground's `climate` attribute both read it, so the ground past the last trees shows the same forest. No three.js.
- `src/forest-floor.ts` - the ground of a forest (the `forests` feature): humus, needles, moss and, under broad-leaved trees, fallen leaves near the camera; dark ground between the crowns that are drawn; and past the last trees drawn the lumps of their crowns, in the tone of their stand, which let sun through like the drawn ones.
- `src/water.ts` - open water near the camera (the `livingWater` feature): moving waves, the bed seen through it, and the sky and a lake's dark banks mirrored in it.

### From Stillpine

- `src/stillpine/` - trees, forest floor, water, the pause menu's shell, the HUD's pen and the walker with its Jolt physics made for another game, kept apart from this one so they can become a library: nothing in it imports from the rest of the game. Its [README](../src/stillpine/README.md) says where each module came from and what changed.

The walker and its physics are identical copies, in the game only with the `onFoot` feature:

- `src/stillpine/walker.ts` - poses, what a walker needs to know about the ground, and a simple walker gliding over it.
- `src/stillpine/gait.ts`, `src/stillpine/head.ts` - how the walking body gets going, stops and turns, and how the head rides on it.
- `src/stillpine/character.ts` - the walker in the physics world: a capsule with a slope limit, steps up and a slide round trunks.
- `src/stillpine/physics.ts`, `src/stillpine/solids.ts` - the Jolt world, with ground streamed in tiles, any gravity, a fixed step and rays, and the shapes it collides with.
- `src/stillpine/jolt.ts` - fetches Jolt when called, as a chunk of its own.

### On foot (the `onFoot` feature, off until it is finished)

- `src/walking/on-foot.ts` - getting out of the landed ship and back in, and the frame loop's one way into the modules below: fetches Jolt on the way down, brings the ground round the ship in, puts the ship in the way as a box, sets the camera and its lens, and stands in for the ship wherever the game asks where the player is.
- `src/walking/walk.ts` - one walk: Stillpine's walker, gait and head in the frame round the walker, and the change to the next frame.
- `src/walking/frame.ts` - the flat frame a walk happens in: metres across a plane that touches the planet, and the height above it along the planet's radius. A new one keeps the last one's bearings. No page, so it runs in Node.
- `src/walking/walk-ground.ts` - one frame's Jolt world: asks for the squares round the walker, adds at most one per frame and says where one can stand.
- `src/walking/footing.ts` - a square of ground to stand on, sampled in the worker from the triangles that are drawn there, with the water over it. No three.js.

### Scatter (the `scatter` feature)

- `src/scatter/layers.ts` - the seam for whatever is scattered on the ground: a layer's sizes, shapes, the distances it is drawn to each way, and its rules for where its objects stand and how. No three.js.
- `src/scatter/rocks.ts` - the rocks' layer: thick on high, steep, cold and dry ground, in fields with gaps between. No three.js.
- `src/scatter/trees.ts` - the trees' layer (the `forests` feature): thick in forest and taiga, in groves on grassland, single on the savanna, with a treeline and kinds by climate that keep together; how tall they grow, how they clump and their leaves' tone come from the stand. No three.js.
- `src/scatter/undergrowth.ts` - the undergrowth's layer (`forests`): grass, bilberry under trees, thinner there for want of light, straw where it is dry. No three.js.
- `src/scatter/cleared.ts` - how far a settlement and its fields have cleared the ground at a point. No three.js.
- `src/scatter/tiles.ts` - the tiles round a place and what stands on one: a jittered lattice of spots, each rolled from a hash of its place, kept off water, roads and levelled land, packed for the GPU. No three.js.
- `src/scatter/tile-store.ts` - which tiles are wanted round the camera, which are asked for and which page of the store each loaded one has. No three.js.
- `src/scatter/rings.ts` - how an object is drawn by its distance in radii (full mesh, simple mesh, card, nothing), what casts shadows, and the lists of objects to draw each way.
- `src/scatter/picker.ts` - what a backend's picker does: load tiles, fill the lists each frame, and hand the materials their objects.
- `src/scatter/pick-gpu.ts` - the picker on WebGPU: a compute shader culls every loaded object, picks its rings and counts it into indirect draws.
- `src/scatter/pick-cpu.ts` - the picker on WebGL 2, whose compute has neither atomics nor indirect draws: the same tests on the CPU, whole tiles first, into instanced attributes.
- `src/scatter/rock-shapes.ts` - the rocks' meshes, full and simple, cut by random planes.
- `src/scatter/cards.ts` - the cards for far objects: an atlas of normals, coverage and, for plants, colours from directions all round each shape, baked on the GPU at start, and how a card faces the camera and reads it.
- `src/scatter/look.ts` - what every scattered object's material shares in TSL: reading and placing the object, the dissolves between rings, the sun and the sky at the camera; and the seam for a layer's look.
- `src/scatter/rock-look.ts` - the rocks' materials: meshes, cards and shadow casters. A rock has the colour of the rock type it lies on.
- `src/scatter/plant-look.ts` - the same for plants, trees and undergrowth alike, which bend in the wind on every ring, let sun through their leaves, take light from the sky and the ground and carry snow.
- `src/scatter/tree-look.ts` - the kinds of tree as forms of Stillpine's generator, their bark and leaves, the soil's colour at a stem's foot, and the shade inside and under a crown, kept in the vertex colours so that the cards baked from them have it too.
- `src/scatter/undergrowth-look.ts` - the undergrowth's patches and colours.
- `src/scatter/scatter.ts` - has the tiles round the camera built, grows new ones in, has the picker run and draws the lists.

### Settlements (the `settlements` feature)

- `src/settlements/habitability.ts` - how good a spot is to live at, 0 to 1, from the ground's slope, climate, water and shelter; water, ice, rifts too narrow to live in and steep ground score zero. No three.js, so it runs in the worker and in Node.
- `src/settlements/sites.ts` - the site map: cities, towns, hamlets, farms, the outposts of the barer worlds and works, each a pure function of the planet's seed and a cell of its face, with a society and a state; answers for a circle or a patch. No three.js.
- `src/settlements/ground-prep.ts` - the land settlements stand on, as earthworks: smoothed over a small spline grid per site, level in the middle, natural on steep hillsides and lake shores and past the edge. No three.js.
- `src/settlements/roadbed.ts` - the ground under a road, as earthworks: a grade within a limit, cut and filled, with banks. No three.js.
- `src/settlements/road-net.ts` - the roads (they and all below them the `roads` feature): each site to the nearest larger one, bigger ones to a second in another direction, along the cheapest way by length, slope and turns over a jittered lattice of 900 m cells; small roads join the highways they meet. Worked out link by link when asked for, with their beds or as lines alone. No three.js.
- `src/settlements/road-works.ts` - the roads' beds as earthworks for a patch or a point, found by blocks of the cube face, and handing a block's roads over to another thread. No three.js.
- `src/settlements/settled.ts` - everything settled on one planet, made once per terrain: the site map, the ground prepared for sites, the roads and their beds, the landing pads. No three.js.
- `src/settlements/layout.ts` - a site's streets, blocks by use (centre, housing, industry, farms), plots and landing pad: a grid lined up with the main road and bent to run along slopes. No three.js.
- `src/settlements/ground-chart.ts` - roads, streets, blocks and whole sites round a place as a texture the ground shader reads: a grid of cells, each with a list of the shapes that reach it, at three scales. No three.js.
- `src/settlements/chart-worker.ts` - draws the charts off the main thread; the finest comes with the roads and landing pads near it.
- `src/settlements/ground-cover.ts` - paints the charts on the ground in TSL: roads with their markings, plots, fields, pads, their floodlight and lamps, sharp at any range; and asks for new charts as the camera moves on.
- `src/settlements/light-map.ts` - how a planet's lit sites lie in the night lights' texture, one texel per cell of the site map, and the list of them the worker sends. No three.js.
- `src/settlements/night-lights.ts` - the settlements' lights at night in TSL, as light the ground gives off: each pixel finds its site in the texture and draws single lights up close and a glow or a point from orbit, tinted by society, with the mean light of its streets where no chart shows them; and which lights to ask the worker for.
- `src/settlements/site-worker.ts` - answers site queries and lists the lit sites off the main thread, apart from the patches' worker.
- `src/settlements/site-overlay.ts` - the debug dots by kind, turned on with `window.farfall.setSites(true)`.

#### Names (the `placeNames` feature)

- `src/settlements/speech.ts` - the word parts of each society, by kind of planet. Data only.
- `src/settlements/names.ts` - the names of sites, landing pads, districts and streets, and the households at the plots with their addresses, all from the seed; no name comes twice near itself. No three.js.
- `src/settlements/place-pick.ts` - which settlement near the ship the pilot means: the one ahead, bigger ones first, kept while the ship is at it. No three.js.
- `src/settlements/place-worker.ts` - answers off the main thread which named settlements are near, where one's landing pad is, who lives there and what stands on works; `src/settlements/ask.ts` is the main thread's end of it.
- `src/settlements/places.ts` - the settlements and the landing pad the HUD shows for the ship's place, asking the worker as it moves on.
- `src/hud-places.ts` - draws them: brackets or an edge arrow with name, kind and distance for the one picked or its pad, names on stalks for the others.

#### Landing pads (the `landingPads` feature)

- `src/settlements/pads.ts` - each pad's level ground as an earthwork, handed from thread to thread like the roads, where its lights stand and whether a ship is over it. No three.js.
- `src/settlements/landing-pads.ts` - the pads round the ship: their lights, a ring and a row that leads in with a running flash, in one mesh; and the delivery made by coming to rest on one.
- `src/deliveries.ts` - the deliveries made, one per site id, remembered in the browser. No three.js.

### Map

The sheets a map needs, the ground map on the HUD (the `groundMap` feature), which shows low over a planet with ground, and the map in the pause menu (`menuMap`). Nothing runs until one of them asks. `window.farfall.groundMap()` and `window.farfall.menuMap()` give the checks what they show.

- `src/map/frame.ts` - a sheet's flat frame: places at their true distance and direction from its middle and back, how a ship is turned on it, and north, also at the poles. No three.js.
- `src/map/outlines.ts` - the outlines of water on a grid of depths as closed rings, and lines packed into flat arrays. No three.js.
- `src/map/sheet.ts` - the ground round a place on a sheet: settlements, landing pads, roads and shores. No three.js.
- `src/map/map-view.ts` - what a map reads each frame: its sheet, the ship on it and north; asks for the next sheet before the map comes to the edge. No page, so it runs in Node.
- `src/map/map-worker.ts` - draws up the sheets off the main thread; `src/map/ask.ts` is the main thread's end of it and of the next one.
- `src/map/paint.ts`, `src/map/paint-worker.ts` - paint a sheet's water and roads as a picture, off the main thread.
- `src/map/picture.ts` - has a sheet painted in a look's colours at the size a map needs.
- `src/map/marks.ts` - the shapes of settlements and of the ship on a map.
- `src/map/ground-map.ts` - what the ground map decides: how far it reaches, when it shows, which way is up, how far it has moved, when its picture is painted again and which settlements are named. No page, so it runs in Node.
- `src/ground-map.ts` - the ground map's picture: moves, turns and scales it under the ship by a CSS transform in a round clip, so no frame draws the ground, and has the next one made.
- `src/hud-map.ts` - what stands upright over it, as instruments: rim, settlements, names, pad, ship, north, range and the arrow to a target beyond the rim.
- `src/map/menu-map.ts` - what the menu's map decides: where it is there, its zoom steps, its scale, how the wheel steps and where names fit. No page, so it runs in Node.
- `src/map/map-pictures.ts` - the menu's map's sheets and pictures per zoom step while it is open: asks for one at a time and lets another step's picture stand in meanwhile. No page, so it runs in Node.
- `src/menu-map.ts` - draws the menu's map: the picture in a round clip with settlements, names and ship over it, the legend beside it, and the keys, buttons and wheel that zoom.

### Industry (the `industry` feature)

Works are sites of their own kinds (plant, mine, geothermal) in a last grid of the site map, so level ground, roads, pads, names and night lights come from the settlements' modules.

- `src/industry/compound.ts` - how works are laid out: a fenced rectangle lined up with its road, streets, and which unit or pad each cell holds. No three.js.
- `src/industry/kit.ts` - the kit of shapes: boxes, halls, round bodies, pipes, beams and lattices with a colour and a finish, collected into one mesh, near or far, with its lamps and plumes. No three.js.
- `src/industry/parts.ts` - what several works share, built from the kit: tanks, chimneys, cooling towers, halls, pipe racks, conveyors, heaps. No three.js.
- `src/industry/units.ts` - what fills a cell: power station, refinery, tank farm, container yard, headframe, bucket-wheel excavator, wells, pools and so on. No three.js.
- `src/industry/works.ts` - builds one site's mesh, lamps and plumes from its layout, with the fence, the pipe rack and the masts that tie it together. No three.js; runs in `src/settlements/place-worker.ts`.
- `src/industry/look.ts` - the works' one material in TSL: the finishes, weather, windows lit at random and the floodlights' glow at night.
- `src/industry/plumes.ts` - steam, smoke and ash as puffs that are a function of the scene's time.
- `src/industry/industry.ts` - loads the works within 40 km of the camera and shows them near or far, with their shadows, lamps and plumes.

### Scenery

- `src/scenery.ts` - the stars.
- `src/lamps.ts` - points of light, many in one mesh, never smaller than a few pixels: the landing pads' and the works'.
- `src/streaks.ts` - a streak between two places in the world a few pixels wide, as TSL, for the dust, the stars and the shots.
- `src/space-feel.ts` - what shows speed in space, as streaks: dust wrapped in a box round the camera that streaks with speed, star streaks at cruise speed, and a beacon per far planet so it is a point before it is a disc.

### Air and sky

- `src/air.ts` - the light in one body's air as lookup tables, drawn by screen quads: the sunlight that reaches a height and the light scattered more than once, redrawn when the body changes, and what the camera sees through the air by direction and distance, redrawn every frame; and the reads of them.
- `src/sky.ts` - the sun's light and disc, from where the sun is, and the atmosphere of the nearest body with air: the sky shell and the haze every lit object gets through the scene's fog node, with the clouds' shadow in it; all read `src/air.ts`. It makes the clouds, gives them the sun and the air to be seen through, and keeps them up to date.

- `src/shadows.ts` - the sun's shadows within 650 m of the camera (the `groundShadows` feature): three cascades of shadow maps, moved by whole texels of the world, that only casters on a layer of their own are drawn into.

### Clouds

The `clouds` feature. The game reaches them only through `src/cloud-layer.ts`; the next three modules are the one implementation behind it.

- `src/cloud-layer.ts` - the seam: what the clouds give the game (their shadow, their passes over the scene, their lowest height), what the sky gives them, and the one place that chooses the implementation, or none.
- `src/clouds.ts` - the clouds of the home planet and the ocean world, whichever the camera is at, in TSL: weather from the noise, drifting with the wind, drawn into a map of the planet (cover and each column's base and top, by kind: sheets, heaps, towers); within 30 km a volume 2.3 to 8 km up carved by the shape and detail noise, marched along a view ray and lit by the sun through the cloud, the sky and the ground, lifted clear of high ground near the camera; beyond, fading in by 50 km and out to any distance, a painting on one sphere 3.6 km up (`farClouds`): the map read as coarsely as a pixel is wide plus finer octaves of the weather's noise that fade out before they are finer than a pixel, with made-up light (white where thick, clear where thin, shaded where the map's tops rise towards the sun, warm near the terminator); sunset tints and the clouds' shadow on the ground.
- `src/cloud-noise.ts` - the clouds' noise, baked in code when first asked for: the weather's four channels, a Perlin-Worley shape and a Worley detail volume.
- `src/cloud-pass.ts` - the implementation of the seam and its screen passes: the clouds marched at a quarter of the canvas each way up to the scene's depth, one pixel of each 2x2 block of a half-size history per frame, the rest reprojected from last frame, and the composite over the scene, which also paints the far clouds under them for every pixel of the canvas, with no history; and the cloud debug views, each a shader of its own built when first shown.
- `src/cloud-poses.ts` - the fixed views of the home planet's clouds the checks and look comparisons use, from 30,000 km out down to 60 m: a spot, height, heading and pitch each, and the sun angle for its sunset.

### Frame and bloom

- `src/frame.ts` - one frame on the screen: the scene drawn into a target, the clouds' passes over it, bloom, the display's colours.
- `src/bloom.ts` - the `bloom` feature: soft halos from bright scene light transmitted through the clouds, blurred at five scales and added before display conversion.

### Checks in the page

Fetched when `window.farfall.checks` is first asked for one, so a normal start neither loads nor runs them. They reach the game only through `window.farfall` and import nothing but types from it, or the build would split the game's script in two.

- `src/checks/check.ts` - starts, watches and ends a check: it holds the frame loop, fixes the picture's size, catches page errors, keeps the time limit and holds the state and report to ask for.
- `src/checks/turn.ts` - one check at a time on a machine, by asking the local server that `tools/check-turn.mjs` extends.
- `src/checks/flying.ts` - what the flying checks share: every frame looked at for holes and the budget, waiting for the ground, watching a ground point from the resting ship.
- `src/checks/descent.ts`, `src/checks/travel.ts` - the way down to the home planet, and the trip to the desert planet and back.
- `src/checks/clouds.ts` - the measures of every fixed cloud view.
- `src/checks/picture.ts` - reads the canvas back and measures the picture.

## Frame

Each animation frame, unless the menu is open: advance the clock, apply the actions and read the controls, step the lock's guidance and the flight model in fixed 1/60 s steps at each step's own scene time, each followed by a step of the fight (shots, hits, collisions, weapons), interpolate the ship's pose between the last two steps, place the camera from that pose (on foot the ship rests, no step of the flight model runs, and the walker moves and places the camera instead), place traffic, find the settlements to name, make the delivery if the ship has come to rest on a pad, draw the HUD, move the dust and place the planet beacons, refine every planet's quadtrees, request and choose the patches to draw, ask for the scatter tiles still missing and pick the objects to draw and to cast shadows, ask for the settlement lights and the charts of roads and streets still missing, set the pads' lights, ask for the sites the debug dots show if they are on, place the ash columns, draw what the fight left behind since the last frame, set how the gas giant is seen and lit, update the sky's uniforms for the camera and redraw the air's view table (`src/air.ts`), place every body relative to the camera, draw: the shadow maps if anything near casts into them, where the sky has clouds one face of their weather map, then the scene, the cloud march, its history and the composite. Bloom follows with or without clouds (`src/frame.ts`). The HUD stays on its own canvas above the result.

## Invariants

- One world unit is one metre. World positions are plain JS numbers and never reach the GPU directly.
- The camera stays at the scene's origin and only rotates. Every body's scene position is its world position minus the camera's, subtracted in 64 bits in `src/origin.ts` and nowhere else.
- The simulation only advances in fixed 1/60 s steps; drawing never changes it, so the checks can step it exactly.
- The flight model's ground is `groundHeight` in `src/system.ts`: the height function the patches are built from, at the deepest level's spacing, so the deepest patches are exactly that ground. On a body with a sea it never dips below sea level, nor below a lake's level inside its shore: the ship stands on the water, and the floor only colours it. More than 3 km up it is taken at a coarser spacing, without the roads' beds, so flying high over a region never waits for its roads.
- Vertex and pixel share one height function: the vertices carry the octaves they show well (`carriedSpacings`, `craterSpacings` and `rifts` in `src/terrain.ts`), the pixel adds the rest from the same noise, so the ground looks the same at every level. A change to the bands, craters, rifts or dunes in `src/terrain.ts` needs the same change in `src/relief.ts`.
- Earthworks (`terrain.groundwork`) come after the noise and before the lakes, so they can't let a lake out. The vertices carry the levelled height and slope and the share of natural ground left, and the pixel adds only that share of its own relief. The site map and the roads always read the ground without what follows from them: the natural ground for sites, and that with only the sites' land levelled for roads.
- From `colourLevel` down, the colour's inputs come from that level's octaves, so a point keeps its colour on every deeper level; the grain below is noise that repeats every `detailPeriod` metres, so patches meet without a seam.
- Height, gravity, drag, the speed limit and the HUD measure from the reference body: the planet whose surface is nearest, kept until another is 2% nearer, so it never flickers between two.
- Planet patches are built only in the worker; the main thread draws a node in place of its children until all four can be drawn, so the ground never shows a hole.
- Patch vertices are relative to the patch's own origin, worked out in 64 bits relative to its planet's centre and then placed in the world; the patch is a body like every other object. Patch keys start with the planet's index.
- The sky's shaders work in units of the sky body's radius, the clouds' in the home planet's, which every body with clouds has to share; the camera's offsets from the planet, cloud and atmosphere spheres are worked out in 64 bits on the CPU. Its uniforms live in the render group, so they reach every material each frame.
- Sky, ground haze and the air in front of the clouds come from one table through one function (`airTo`), the sky being its farthest slice, so they agree along the planet's edge. Rays in it end at a sphere at or below the body's lowest ground (`Atmosphere.lowest`); ground below that would get too little haze.
- Nothing that first comes into view in flight is drawn before `ready` in `src/warm-up.ts` says so, or its shader is compiled in the middle of a frame. The scene's lights and fog node stay the same objects from the first frame on: another one has every lit shader compiled again, so what differs between planets is a uniform.
- The first picture's shaders are compiled before it is drawn: `prepareFrame` in `src/renderer.ts` runs a frame that draws nothing and compiles what it would have drawn, while the page says that the game is starting. `window.farfall` is set after that. What asks `ready` with a need of "first" is compiled before the first picture too, everything else after it.
- Until a planet's own ground shaders are compiled, its patches are drawn with `plainGround` in `src/ground.ts`, one small material for all planets. It reads the patches' own attributes, so a change of what those hold has to be made there too.
- On WebGL `ready` can't keep every hitch away: some drivers finish a program only when it is first drawn, over half a second for a ground's. So there a planet has one ground program, the fading one, and keeps the stand-in until it is about a dozen pixels wide (`startPlanets` in `src/planet.ts`). More large programs mean more such hitches.
- The clouds are no part of the scene: one screen pass draws them over it, for sky and ground alike, cut by the scene's depth. Their history follows the camera by its world move since the last frame, subtracted in 64 bits, and starts afresh whenever the view jumps (`CloudLayer.reset`), turns more than 25 degrees in a frame or moves too far for it.
- The clouds' weather map is six cube faces side by side in one target, written and read with the same mapping, so it is the same on both backends; a face keeps the others' pixels when it is redrawn (`drawQuad` with `keep`). The map has mipmaps for the painting of far clouds, read no coarser than level 2, where a face's margin still keeps its neighbours out. The march trusts the map: it steps over clear air by less than half the way to the nearest column the map shows, so a column's top must not rise faster than about 1.5 m per metre.
- A scattered object depends only on the planet's seed, its layer, its size class and its spot in the lattice, never on what is loaded or on the level of the ground under it, and stands on `groundHeight`'s ground. Patches and tiles share one worker, with at most four tiles waiting in it, so the ground never waits behind a long row of them.
- Rings go by distance over radius, so objects of all sizes change over at the same size on screen. Both pickers must make the same choice, and neighbouring rings use the same dissolve with opposite signs, so a pixel shows exactly one of them.
- WebGPU lets a shader read at most 12 uniform buffers and every `uniformArray` is one, so the relief's constants share a single array. The shadows' cascades take several.
- A shader reads at most 16 textures on both backends, and the ground's reads that many. Another surface for it is a layer in an array it already has, never a texture of its own.
- A site depends only on its planet's seed, its own cell and the bigger sites round it, never on the order of queries or on what is kept, so every query and machine agrees. Its id is the hash of its cell, and saved records may rely on it: changing the cells' sizes or the hash orphans them.
- A site's name follows from its cell and its society's word parts (`src/settlements/speech.ts`), so changing any of those lists renames every place of that society. Two sites can only share a name when their cells are 64 or more apart in their grid.
- Roads and layouts follow from the planet's seed alone too: a road from the two sites it joins, a layout from its site, the ground and the roads through it. Workers and the main thread each work them out, or hand them over, and must agree. Streets have no beds; they lie on the site's levelled land. A landing pad is levelled last, over the roads' banks, and its place comes from its site's layout, which never reads the pads' ground.
- A chart lies on the plane that touches the planet at its middle. A patch's offset on it is worked out in 64 bits and handed to the shader per object, so lines don't tremble; a pixel wider than a chart's `margin` allows is left to the next coarser chart, as its cell may not list all it covers.
- A pixel looks up night lights only in its own cell, and a point its site's land, so both must end before the cell's edge: `siteRoom` in `src/settlements/sites.ts` is the room they have.
- The depth buffer is reversed (32-bit float, near plane 1 m, on foot 0.1 m, far plane 10^13 m, as good as infinite) on both backends, so it holds from the ship to the sun.
- A walk's numbers stay small: Jolt works in a frame within a few hundred metres of the walker, which a new one replaces only once all its ground is there. The two differ by a shift along the plane alone, so stride, gait and view carry over and nothing jumps. What a walker stands on is the deepest patches' triangles, not the smooth height between their corners.

## Ground colour from afar

Coasts, snowlines and biomes are worked out per pixel, not stored. A colour per vertex is many pixels wide and staircases along borders. A texture baked per patch was the other choice: a patch covers hundreds of pixels on a dense display, so 128 x 128 texels would still blur, take about 16 times the worker's samples, use more memory per patch and change when a patch splits. Finishing the worker's own noise per pixel is sharp at every distance and hardly changes between levels. It costs GPU time instead: each pixel sums the octaves between its patch's vertices and itself, most between 10 and 100 km up. Three things keep that down: the loops visit only those octaves, a wave has to cover a few pixels before it counts (`shownFrom`), and the noise's gradients are read from a uniform.

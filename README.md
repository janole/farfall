<h1 align="center">Farfall</h1>

<p align="center">
  <a href="https://github.com/janole/farfall/actions/workflows/pages.yml"><img src="https://github.com/janole/farfall/actions/workflows/pages.yml/badge.svg" alt="Pages"></a>
  <a href="https://github.com/janole/farfall/actions/workflows/ci.yml"><img src="https://github.com/janole/farfall/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
</p>

<h3 align="center"><a href="https://janole.github.io/farfall/">▶ Play in your browser</a></h3>

<p align="center">Desktop browser with WebGPU or WebGL 2, and a keyboard (mouse or gamepad optional).</p>

A 3D sci-fi flight simulator for the browser: fly a ship through deep space and down to the surface of a planet.

This is the flight test: a placeholder ship starts 2,000 km above a 600 km planet and can fly down between the rocks on its mountainsides and back, with no loading screen. Rocks lie on every planet, thick on high and steep ground and cleared from fields and roads; near ones cast shadows. The home planet has forests of oak, birch, pine and spruce by climate, with glades and a treeline, lone acacias on its savannas, grass and bilberry underfoot, and lakes and seas with waves you can see into. The planet has a moon 40,000 km away and a second planet, a red desert, 3 million km out. Beyond them lie a world of ice cut by crevasses, one of black basalt with rivers of lava under columns of ash, an ocean dotted with islands, and a banded gas giant whose rings you can fly along, with two moons of its own. The top speed grows with height, from 75 m/s at 50 m, slow enough to fly a valley, to about 600 km/s 2,000 km up and far beyond between the planets, so the trip to the second planet takes about two minutes at full throttle; it falls again as you near the planet ahead. The HUD shows the horizon with a pitch ladder, the heading, speed, throttle and altitude, the height above the ground when low, and a mark where the ship is really heading; near space the horizon and heading fade out. The target planet has a box round it, or an arrow at the screen's edge when it is out of view, with its distance, the closing speed and the time to arrive at full throttle. Near the ground, settlements have their names on them: the one ahead is boxed (or has an arrow at the edge) with its kind and distance, on the scanner too, and within 3 km its landing pad takes over. Every settlement has a pad, level and marked, with a ring of lights and a lit row that leads in to it; land there and you have made your delivery, which the browser remembers.

| Key | Gamepad | Does |
| --- | --- | --- |
| Mouse (click to capture) or arrow keys | Right stick | Pitch and turn: up puts the nose down, left / right banks and turns |
| Q / E | LB / RB | Roll left / right |
| W / S | RT / LT | Throttle lever up / down |
| X | X | Throttle to zero |
| A / D | Left stick sideways | Slide left / right |
| R / F | Left stick up / down | Rise / sink |
| M | A | Flight assist on / off: off, the ship keeps drifting until thrust changes it |
| Z | Right stick click | Cruise drive (travel, the default) / combat drive (capped at 300 m/s) |
| Shift (hold) | Left stick click (hold) | Boost in the combat drive, up to 550 m/s until the meter runs dry |
| Space or left mouse button (hold) | B | Fire the gun, in the combat drive |
| , or mouse wheel | D-pad up | Laser / cannon, in the combat drive |
| Y or right mouse button | Back | Missile at the lock, in the combat drive |
| O or middle mouse button | D-pad down | Flares against missiles, in the combat drive |
| 0 | | Practice drone out / back |
| G | Back | Gravity on / off |
| B | B | Air on / off, for drag and how a bank turns |
| P | | Pitch: plane (up dives, the default) or direct (up climbs), for keys, stick and mouse |
| V | | Steering: plane (banks to turn everywhere, the default) or classic (flat yaw outside air) |
| C | Y | Chase / cockpit view |
| K | | Next ship design: the player's ship and the three enemy types, to look at |
| 1–5 | | Jump to 50 m, 1 km, 10 km, 100 km or 2,000 km above the ground |
| 6 / 7 / 8 | | Jump high above the north pole of the home planet, its moon or the second planet |
| 9 | | Jump high above the north pole of the target planet |
| N | D-pad right | Next target planet |
| L | D-pad left | Lock the traffic nearest the sight, then the next one in view, then clear; in the combat drive with none in view, the nearest pirate |
| J | D-pad up | Follow the lock (locking first if there is none) / hand back |
| U | D-pad down | While following: trail behind or fly alongside; A / D and R / F move the place alongside |
| Esc or the Menu button | Start | Pause, with a menu for a map, the settings and the controls |
| H | | HUD: full, minimal, off (clean view) |
| I | | Debug numbers on / off |
| T | | Move the sun on by 15° (day, sunset, night at the home planet's pole) |

Under the Menu button the game names the keys that help right now, until you have used them. With flight assist on (the default) the throttle sets a target speed, letting go of the stick stops the turn and sideways drift is cancelled. Zero throttle hovers. Left / right banks the ship and the bank turns it; pull the nose up as well to tighten the turn, let go and the wings level: to the horizon near a planet, in space to where they were, and Q / E sets a new level there. At a hover it yaws flat, and with classic steering also in space and on the airless moon. The browser remembers the pitch, steering and HUD settings (what it shows, how large and whether with the map), and the menu's resolution limit for a faster, softer picture. Near the ground the ship climbs over the ground ahead instead of flying into it. To land, slow down, sink with F and let go: below a few metres it settles on the ground. Throttle or R takes off again. On the way out to space or back in, an arc under the heading shows how far the ship has come, past the clouds, the greatest air pressure (Max-Q) and the edge of the air. With flight assist off the ship keeps its velocity until thrust changes it, while the stick still turns it, so it can drift on with the nose pointing elsewhere.

The cruise drive is for travel: its top speed grows with the height as above. The combat drive drops the ship to 300 m/s at once and keeps it there (lower near the ground) so fights stay close; the main engines push harder than reverse and the sideways and up/down thrusters, and the boost lifts the cap for four seconds of charge, then cools down until the meter is full again. Following traffic switches back to the cruise drive. Hitting the ground or another ship fast costs shields and hull, and hitting it very fast destroys the ship.

The combat drive arms the weapons; the mouse buttons and the wheel are theirs once the mouse is captured, and a gamepad's B, Back and D-pad up and down change over to them. The laser hits at once but reaches only 1.8 km and weakens with distance, the cannon's shots reach 3 km and take their time, so aim them at the lead pipper: when it turns bright the guns swivel the last bit themselves. Both heat the ship and lock up when it is too hot. A missile needs a lock and a moment with the target ahead, until the ring round it is closed; missiles that come for you are marked in red, and flares draw them off. Missiles and flares come back with time. Shields take hits first and recharge once nothing has hit them for a while; the hull doesn't mend. A destroyed ship comes back whole where it last changed into the combat drive or jumped to. 0 sends out a practice drone that shoots back when hit.

Pirates (orange marks: the light Wasp, the Raider and the heavy Brute) circle in small groups in low orbit round every planet, one of them over each north pole, and beside the place a jump to another planet arrives at. The groups are always in the same places, with rookies, seasoned pilots and aces among them, and patrols (green) that fight on your side in some. They fly by the same rules as your ship: they chase, break off, dodge and drop flares, and most run when their hull is low. Only the group near you is awake; fly away and it goes back to its post, and one you have beaten stays away for ten minutes. With the combat drive on and no traffic in view, L locks the nearest pirate, and once a locked one is destroyed the lock moves on to the next.

Traffic (satellites, relays, freighters between the planets, aircraft, and shuttles that land at the industrial sites and take off again) can be locked: a diamond marks it, or an arrow at the screen's edge. With flight assist on the ship then flies to it and holds station behind it, or alongside it in formation, through its turns. Steering, throttle or zero throttle takes over again with the lock kept, as does sliding or rising while trailing. Contacts faster than the ship may fly there are turned down, and the lock is lost when the contact gets out of range. The combat HUD adds a 3D scanner in the lower left corner (contacts by bearing and range, on stalks to their height above or below the ship), the ship's shields, hull and heat beside it, shield and hull bars over the lock and, within the gun's reach, a lead pipper where to aim. In the combat drive the gun in use, the missiles and the flares left are over the ship's bars.

Low over the ground, below about 10 km, a map in the lower right corner of the full HUD shows what is round the ship, turned so that its nose points up: seas and lakes (or lava and ice), roads, settlements with the names of a few, the landing pad flown to and north. It reaches four times the ship's height, from 2 to 40 km; a target further away is an arrow on its rim. The menu's HUD settings switch it off.

The pause menu has a larger map, north up, with the ship in the middle and the places you have delivered to ticked off. The wheel, + and − or its two buttons zoom from 10 km out to half the planet's radius, at most 300 km. In space, and over the gas giant, the menu leaves it out.

It runs in a desktop browser and everything in it but its typefaces is made in code. To play locally, run `pnpm install`, then `pnpm run dev`, or `pnpm run build && pnpm run preview` for the built game.

## Working on the game

The sources are strict TypeScript modules under `src/`, built with [Vite](https://vite.dev). There is no game engine: [three.js](https://threejs.org) is the renderer, drawing with WebGPU where the browser has it and WebGL 2 where it doesn't. Add `?renderer=webgl` to the page's address to force WebGL 2, `?hud=full`, `minimal` or `off` to start with that HUD, `?hudsize=90` for its size in percent (80 to 110), `?look=hologram`, `blend`, `rally` or `green` for the look of the HUD and the menu, and `?pixels=1.5` to draw at most that many pixels per CSS pixel (0.5 to 2); none of these four is remembered.

- Node 22 or newer and [pnpm](https://pnpm.io) (pinned in `package.json`; `corepack enable` picks it up). Run `pnpm install` once, then `pnpm exec playwright install chromium` for the browser checks.
- `pnpm run dev` starts a local dev server.
- `pnpm run build` writes the playable game to `dist/` as a static site with relative paths, and `pnpm run preview` serves it. `dist/` is not committed.
- `pnpm run ok` runs what a change must pass: build, a report of the gzipped size of `dist/`, type check, lint with fixes and the Node tests. `pnpm run qa` is the same without fixing lint.
- `pnpm run boot:check` serves the built page locally, with every other request blocked, in headless Chromium and fails on page errors or a blank canvas; `pnpm run descent:check` flies the built game from orbit to the ground there and fails on holes, patches over budget or jitter; `pnpm run travel:check` flies from planet to planet and back and prints the leg times. CI runs only the boot check, since the flights take far longer than its time limit on a hosted runner; run the others by hand.
- `.github/workflows/pages.yml` builds the game and publishes it to GitHub Pages on every push to `main`.

`AGENTS.md` holds the rules for changes.

## License

Farfall is licensed under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE) (FSL-1.1-ALv2). Each release becomes available under Apache 2.0 two years after it is published.

Third-party software: [three.js](https://github.com/mrdoob/three.js), MIT License. Typefaces: [Saira](public/saira-license.txt), [Barlow](public/barlow-license.txt) and [Overpass](public/overpass-license.txt), SIL Open Font License 1.1. The ground's scanned surfaces (Grass004, Ground031, Ground055S, Ground067, Ground077, Ground080, Ground083, Gravel022, Rock026 and Rocks008) are from [ambientCG](https://ambientcg.com), CC0 1.0.

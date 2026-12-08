import { Mesh, MeshStandardMaterial, SphereGeometry } from "three/webgpu";

import { color } from "./palette.ts";
import type { WorldVec } from "./world.ts";

// The planet as a plain flat-shaded sphere until the quadtree planet replaces it. Its poles are on
// the world frame's y axis, so the north pole is an exact vertex to stand on. The sphere is cut
// finely enough that its flat faces sit at most about 3 m inside the true surface the flight model
// stops the ship at.

/** The planet's radius in metres: a tenth of Earth's. Change it to try another size. */
export const planetRadius = 600_000;

/** The ground's height above the planet's radius, in metres, in the direction of a world position. */
export const groundHeight: (direction: WorldVec) => number = () => 0;

/** A plain sphere of the planet's radius, centred on its own origin. */
export function makePlanet(): Mesh
{
    return new Mesh(new SphereGeometry(planetRadius, 1024, 512), new MeshStandardMaterial({ color: color("planetLand"), flatShading: true, roughness: 1 }));
}

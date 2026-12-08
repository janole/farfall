import { Mesh, MeshStandardMaterial, SphereGeometry } from "three/webgpu";

import { color } from "./palette.ts";

// The planet as a plain flat-shaded sphere until the quadtree planet replaces it. Its poles are on
// the world frame's y axis, so the north pole is an exact vertex to stand on.

/** The planet's radius in metres: a tenth of Earth's. Change it to try another size. */
export const planetRadius = 600_000;

/** A plain sphere of the planet's radius, centred on its own origin. */
export function makePlanet(): Mesh
{
    return new Mesh(new SphereGeometry(planetRadius, 256, 128), new MeshStandardMaterial({ color: color("planetLand"), flatShading: true, roughness: 1 }));
}

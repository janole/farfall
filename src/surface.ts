import type { Terrain } from "./terrain.ts";
import { fieldAt } from "./terrain.ts";

// What the worker knows of a body's climate at a vertex: one or two smooth noise fields by kind of
// body, too broad to need more than a vertex. The ground shader turns them into colours per pixel,
// together with the height, the slope and the latitude (src/ground-colour.ts).

/** From this quadtree level down, what colours the ground comes from the octaves this level shows well, so it doesn't change between levels. */
export const colourLevel = 10;

/**
 * How much the detail band's hills shift the first climate field, so its borders are ragged down to
 * a pixel: the worker adds the share from the octaves its vertices carry, the shader the rest.
 */
export const climateRoughness = 0.5;

/** The climate fields at a unit direction, each about -1 to 1, written into out: moisture and warmth on the home planet, elsewhere only mottling. */
export function climateAt(terrain: Terrain, x: number, y: number, z: number, rough: number, out: number[]): void
{
    const earth = terrain.kind === "earth";
    out[0] = fieldAt(terrain, x, y, z, earth ? 2.5 : 6, earth ? 8 : 4) + climateRoughness * rough;
    if (earth) {out[1] = fieldAt(terrain, x, y, z, 5, 4);}
}

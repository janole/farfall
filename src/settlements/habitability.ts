import { biomeAt } from "../surface.ts";
import type { Terrain } from "../terrain.ts";
import { riftAt, smoothstep, surfaceAt } from "../terrain.ts";

// Where people would live: a score from 0 to 1 for a spot, from the ground itself. It is worked out
// from the same heights and climate as the patches, so it needs no map and is the same on every
// machine. Each kind of body has its own rules: the home planet wants a mild climate and water near
// by, the desert planet shelter from the wind (its canyon floors and basins), the others only level
// ground. Water, frozen or not, lava, crevasses and steep ground score zero everywhere. Pure, so it
// runs in the worker and in Node.

/** A unit vector from a planet's centre. */
export type Direction = readonly [number, number, number];

/** The vertex spacing the ground is judged at, in metres: fine enough to show every lake, and always the same, so the answer is too. */
const judgedSpacing = 60;
/** A site's middle stands at least this far above the water, in metres, more than the octaves finer than judgedSpacing can take away. */
const dryMargin = 12;
/** Ground this steep, in metres per metre across a site, starts to count against it, and rules it out. */
const steepness = [0.03, 0.14] as const;
/** Points looked at on each ring round a spot. */
const ringPoints = 6;
/** More of a site's edge than this under water leaves too little land for it. */
const wettestEdge = 0.34;

/** How far out a site feels its surroundings, in metres: its own edge, then where water or high ground still counts as near. */
export type Reach = readonly [edge: number, near: number, far: number];

/** Two unit directions along the ground at a unit direction, square to each other. */
export function tangents([x, y, z]: Direction): readonly [Direction, Direction]
{
    // From whichever of y and x lies further from it.
    const [hx, hy] = Math.abs(y) < 0.9 ? [0, 1] : [1, 0];
    const [ax, ay, az] = [hy * z, -hx * z, hx * y - hy * x];
    const length = Math.hypot(ax, ay, az);
    const [ex, ey, ez] = [ax / length, ay / length, az / length];
    return [[ex, ey, ez], [y * ez - z * ey, z * ex - x * ez, x * ey - y * ex]];
}

// Points evenly round a unit direction, a distance along the ground away.
function* ring(terrain: Terrain, [x, y, z]: Direction, distance: number): Generator<Direction>
{
    const angle = distance / terrain.radius;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const [[ex, ey, ez], [fx, fy, fz]] = tangents([x, y, z]);
    for (let k = 0; k < ringPoints; k++)
    {
        const turn = 2 * Math.PI * k / ringPoints;
        const [c, s] = [sin * Math.cos(turn), sin * Math.sin(turn)];
        yield [cos * x + c * ex + s * fx, cos * y + c * ey + s * fy, cos * z + c * ez + s * fz];
    }
}

/** The mean slope from a point to a ring round it, in metres per metre, as the field judges it; the water's surface counts as level ground. */
export function slopeAcross(terrain: Terrain, direction: Direction, distance: number): number
{
    const { height } = surfaceAt(terrain, ...direction, judgedSpacing);
    let rise = 0;
    for (const point of ring(terrain, direction, distance)) {rise += Math.abs(surfaceAt(terrain, ...point, judgedSpacing).height - height);}
    return rise / ringPoints / distance;
}

// How mild a climate is, from the biome or the latitude; 0 on ice, snow and frost.
function climateScore(terrain: Terrain, direction: Direction, height: number): number
{
    if (terrain.kind === "earth")
    {
        const altitude = height - (terrain.seaLevel ?? 0);
        const { temperature, moisture } = biomeAt(terrain, ...direction, altitude);
        const watered = 0.3 + 0.7 * smoothstep(0.2, 0.45, moisture) - 0.25 * smoothstep(0.65, 0.95, moisture);
        return smoothstep(0.22, 0.55, temperature) * watered;
    }
    if (terrain.kind === "desert")
    {
        const [x, y, z] = direction;
        const latitude = Math.abs(x * terrain.axis[0] + y * terrain.axis[1] + z * terrain.axis[2]);
        return 1 - smoothstep(0.7, 0.9, latitude);
    }
    return 1;
}

// Whether a crevasse or a lava channel runs through a site: the desert's canyons are broad enough to live in.
function split(terrain: Terrain, direction: Direction, edge: number): boolean
{
    if (terrain.kind === "desert") {return false;}
    return riftAt(terrain, ...direction) > 0 || [...ring(terrain, direction, edge / 2), ...ring(terrain, direction, edge)].some(point => riftAt(terrain, ...point) > 0);
}

/** Ground this steep across a site is too steep for works, which stand on one level. */
const worksSteepness = [0.015, 0.075] as const;
/** The home planet's temperature below which works live off the heat below ground, and below which there is too much ice for any. */
const cold = { geothermal: 0.58, ice: 0.14 } as const;

function temperatureAt(terrain: Terrain, direction: Direction): number
{
    const { height } = surfaceAt(terrain, ...direction, judgedSpacing);
    return biomeAt(terrain, ...direction, height - (terrain.seaLevel ?? 0)).temperature;
}

/** Whether a spot lies in cold country on the home planet. */
export function isCold(terrain: Terrain, direction: Direction): boolean
{
    return terrain.kind === "earth" && temperatureAt(terrain, direction) < cold.geothermal;
}

/** How good a spot is for works, 0 to 1: level and dry all round, near a coast or in a valley, whatever the climate but for the ice. */
export function workability(terrain: Terrain, direction: Direction, [edge, near, far]: Reach): number
{
    const { height, depth } = surfaceAt(terrain, ...direction, judgedSpacing);
    if (depth > -dryMargin || terrain.kind === "earth" && temperatureAt(terrain, direction) < cold.ice) {return 0;}
    let rise = 0;
    for (const point of ring(terrain, direction, edge))
    {
        const sample = surfaceAt(terrain, ...point, judgedSpacing);
        if (sample.depth > -dryMargin / 2) {return 0;}
        rise += Math.abs(sample.height - height) / ringPoints / edge;
    }
    if (rise >= worksSteepness[1] || split(terrain, direction, edge)) {return 0;}
    let [water, above] = [0, 0];
    for (const [share, distance] of [[1, near], [0.6, far]] as const)
    {
        for (const point of ring(terrain, direction, distance))
        {
            const sample = surfaceAt(terrain, ...point, judgedSpacing);
            if (sample.depth > 0) {water = Math.max(water, share);}
            above += (sample.height - height) / ringPoints / 2;
        }
    }
    const shelter = smoothstep(-20, 250, above);
    return (1 - smoothstep(...worksSteepness, rise)) * (terrain.kind === "earth" ? 0.2 + 0.5 * water + 0.3 * shelter : 0.4 + 0.6 * shelter);
}

/** How good a spot is to live at, 0 to 1, for a site with a reach. */
export function habitability(terrain: Terrain, direction: Direction, reach: Reach): number
{
    const { height, depth } = surfaceAt(terrain, ...direction, judgedSpacing);
    if (depth > -dryMargin) {return 0;}
    const climate = climateScore(terrain, direction, height);
    if (climate <= 0) {return 0;}

    let [rise, water, above] = [0, 0, 0];
    for (const [r, distance] of reach.entries())
    {
        let wet = 0;
        for (const point of ring(terrain, direction, distance))
        {
            const sample = surfaceAt(terrain, ...point, judgedSpacing);
            if (sample.depth > 0) {wet++;}
            if (r === 0) {rise += Math.abs(sample.height - height);}
            else {above += sample.height - height;}
        }
        if (r > 0)
        {
            water = Math.max(water, wet > 0 ? 1 / r : 0);
            continue;
        }
        // Most spots fail here, before the wider rings are worked out.
        if (wet / ringPoints > wettestEdge || rise / ringPoints / distance >= steepness[1]) {return 0;}
        water = wet > 0 ? 1 : 0;
    }
    if (split(terrain, direction, reach[0])) {return 0;}
    const level = 1 - smoothstep(...steepness, rise / ringPoints / reach[0]);
    // Ground lower than what surrounds it: a valley, a canyon's floor or a basin.
    const shelter = smoothstep(-20, 250, above / ringPoints / 2);
    if (terrain.kind === "earth") {return level * climate * (0.3 + 0.45 * water + 0.25 * shelter);}
    return level * climate * (terrain.kind === "desert" ? 0.3 + 0.7 * shelter : 0.5 + 0.5 * shelter);
}

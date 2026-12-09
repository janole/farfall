import type { SurfaceKind, Terrain } from "./terrain.ts";
import { heightAt, makeTerrain } from "./terrain.ts";
import type { WorldVec } from "./world.ts";

// The solar system: a sun and the bodies with a surface, each a 64-bit world position, a radius
// and its parameter set. The world frame is centred on the sun's resting place. Distances are
// compressed, not real: the moon is 40,000 km from the home planet, the desert planet 3 million
// km further out. The planets stay put. Nothing here touches three.js, so it runs in the worker
// and in Node.
//
// The reference body is the one whose surface is nearest the ship: height, gravity, drag, the
// speed limit and the HUD all measure from it.

/** A body with a surface the ship can fly down to. */
export interface Planet {
    name: string;
    /** Its index in `planets`, which patch requests and keys carry. */
    index: number;
    /** Its centre in the world frame, in metres. */
    position: WorldVec;
    radius: number;
    terrain: Terrain;
    /** Gravity at the radius, in m/s². */
    gravity: number;
    /** The air's density at the ground relative to the home planet's; 0 for none. */
    air: number;
}

/** The sun: a world position and a radius. Its light comes from where it is. */
export interface Star {
    position: WorldVec;
    radius: number;
}

/** The home planet's distance from the sun, in metres. */
export const sunDistance = 10_000_000_000;
/** The sun's angle from overhead at the home planet's north pole when the game starts, in degrees. */
export const startSunAngle = 37;

/** The unit direction from the home planet's centre to the sun at an angle from overhead at its north pole. */
export function sunBearing(degrees: number): WorldVec
{
    const a = degrees * Math.PI / 180;
    // The sun sets over the pole towards this bearing.
    const bearing = 0.6;
    return { x: Math.sin(a) * Math.cos(bearing), y: Math.cos(a), z: Math.sin(a) * Math.sin(bearing) };
}

/** How a body's ground looks: its kind, its sea level (null for none) and how far its spin axis leans from +y, in degrees. */
interface Look {
    kind: SurfaceKind;
    seaLevel: number | null;
    tilt: number;
}

// The spin axis leans from +y towards +z, so the jump spot over +y sits at a middle latitude
// rather than on an ice cap.
function planet(name: string, index: number, position: WorldVec, radius: number, seed: number, relief: number, gravity: number, air: number, look: Look): Planet
{
    const lean = look.tilt * Math.PI / 180;
    const axis = [0, Math.cos(lean), Math.sin(lean)] as const;
    return { name, index, position, radius, terrain: makeTerrain({ radius, seed, relief, kind: look.kind, seaLevel: look.seaLevel, axis }), gravity, air };
}

const toSun = sunBearing(startSunAngle);
const homeCentre = { x: -toSun.x * sunDistance, y: -toSun.y * sunDistance, z: -toSun.z * sunDistance };

/** The sun, at the world frame's origin until T moves it. Its disc is drawn at 0.7° across, larger than real. */
export const sun: Star = { position: { x: 0, y: 0, z: 0 }, radius: 120_000_000 };

/** The Earth-like home planet: the flight spike's 600 km world, with seas covering about two thirds of it. */
export const home = planet("Home", 0, homeCentre, 600_000, 20_395_831, 1, 9.81, 1, { kind: "earth", seaLevel: 250, tilt: 50 });
/** The home planet's airless, cratered moon, 40,000 km away. */
export const moon = planet("Moon", 1, { x: homeCentre.x + 28_000_000, y: homeCentre.y + 6_000_000, z: homeCentre.z - 28_000_000 }, 170_000, 7_310_442, 0.6, 1.6, 0, { kind: "moon", seaLevel: null, tilt: 30 });
/** The red desert planet with a thin atmosphere, about 3 million km away and further from the sun. */
export const desert = planet("Desert", 2, { x: homeCentre.x - 1_400_000_000, y: homeCentre.y - 1_900_000_000, z: homeCentre.z + 1_800_000_000 }, 480_000, 91_806_127, 0.8, 3.7, 0.3, { kind: "desert", seaLevel: null, tilt: 35 });

/** Every body with a surface, in index order. */
export const planets: readonly Planet[] = [home, moon, desert];

/** Moves the sun to an angle from overhead at the home planet's north pole, at its usual distance; for looking at day, sunset and night. */
export function placeSun(degrees: number): void
{
    const { x, y, z } = sunBearing(degrees);
    sun.position = { x: home.position.x + x * sunDistance, y: home.position.y + y * sunDistance, z: home.position.z + z * sunDistance };
}

/** A world position relative to a body's centre. */
export function relative(body: Planet, position: WorldVec): WorldVec
{
    return { x: position.x - body.position.x, y: position.y - body.position.y, z: position.z - body.position.z };
}

/** A world position's distance from a body's centre. */
export function centreDistance(body: Planet, position: WorldVec): number
{
    return Math.hypot(position.x - body.position.x, position.y - body.position.y, position.z - body.position.z);
}

/** The ground's height above a body's radius, in metres, in the direction of a world position. */
export function groundHeight(body: Planet, position: WorldVec): number
{
    const { x, y, z } = relative(body, position);
    const r = Math.hypot(x, y, z);
    return heightAt(body.terrain, x / r, y / r, z / r, body.terrain.finestSpacing);
}

/** The point on a body's ground straight below or above a world position. */
export function groundPoint(body: Planet, position: WorldVec): WorldVec
{
    const { x, y, z } = relative(body, position);
    const scale = (body.radius + groundHeight(body, position)) / Math.hypot(x, y, z);
    return { x: body.position.x + x * scale, y: body.position.y + y * scale, z: body.position.z + z * scale };
}

/** How far a world position is above a body's radius; the reference body is chosen by it. */
export function surfaceDistance(body: Planet, position: WorldVec): number
{
    return centreDistance(body, position) - body.radius;
}

/** Another body becomes the reference only once its surface is this share nearer than the current one's. */
const referenceMargin = 0.02;

/** The body whose surface is nearest a world position, keeping the current one until another is clearly nearer. */
export function chooseReference(position: WorldVec, current: Planet): Planet
{
    let best = current;
    let bestDistance = surfaceDistance(current, position) * (1 - referenceMargin);
    for (const body of planets)
    {
        const distance = surfaceDistance(body, position);
        if (distance < bestDistance) {[best, bestDistance] = [body, distance];}
    }
    return best;
}

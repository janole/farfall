import { features } from "./features.ts";
import { settlementsOf } from "./settlements/settled.ts";
import type { StoneSet } from "./soil-types.ts";
import type { SurfaceKind, Terrain } from "./terrain.ts";
import { heightAt, makeTerrain } from "./terrain.ts";
import type { WorldVec } from "./world.ts";

// The solar system: a sun and the bodies round it, each a 64-bit world position, a radius
// and its parameter set. The world frame is centred on the sun's resting place. Distances are
// compressed, not real: the moon is 40,000 km from the home planet, the other planets 3 to 7 million
// km, each its own way. The planets stay put. Nothing here touches three.js, so it runs in the worker
// and in Node.
//
// The gas giant is a body like the others, so it can be targeted, flown to and measured from, but
// its ground is only a floor under the ship, too high up to touch its clouds: src/giant.ts draws it.
//
// The reference body is the one whose surface is nearest the ship: height, gravity, drag, the
// speed limit and the HUD all measure from it.

/** A body the ship can fly down to. */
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
    /** The air's density at the ground relative to the home planet's, for drag; 0 for none. */
    air: number;
    /** How its air scatters light, for the sky; null for none. */
    atmosphere: Atmosphere | null;
}

/**
 * How a body's air scatters light at the ground: Rayleigh scattering by the gas and Mie scattering
 * by haze or dust, per metre and per colour channel (red, green, blue), each thinning upwards
 * with its own scale height.
 */
export interface Atmosphere {
    /** The air's top above the radius, in metres; nothing scatters above it. */
    top: number;
    /** How far below the radius view rays still go, in metres: at least to the body's lowest ground. */
    lowest: number;
    rayleigh: readonly [number, number, number];
    rayleighHeight: number;
    /** Light the gas absorbs per metre without scattering it, thinning as the gas does: ozone's, which keeps twilight skies blue. */
    ozone: readonly [number, number, number];
    /** Light scattered by haze or dust per metre; red, green, blue. */
    mie: readonly [number, number, number];
    /** Light the haze or dust absorbs per metre, on top of what it scatters. */
    mieAbsorb: readonly [number, number, number];
    mieHeight: number;
    /** How strongly the haze or dust scatters forward, per channel: 0 evenly, towards 1 all along the light. */
    mieShape: readonly [number, number, number];
    /** Sunlight strength before the sky's exposure curve; the directional light's is 3, and dust needs more. */
    sunPower: number;
    /** The share of the light scattered more than once that the sky keeps: all of it washes the colours out. */
    glow: number;
    /** The cloud layer of src/clouds.ts and how much cloudier than the home planet's it is, on the cover's scale; null for none. */
    clouds: { more: number } | null;
}

// Earth's sea-level Rayleigh coefficients per metre: what makes the sky blue and the sunset red.
const earthRayleigh = [5.8e-6, 13.5e-6, 33.1e-6] as const;

// The home planet is a tenth of Earth's radius, so at Earth's density and 8 km scale height the
// horizon holds a third of Earth's air and the sunset stays yellow. Half the scale height at 2.4
// times the density keeps the air straight up about Earth's (a white noon sun, a blue zenith) and
// brings the horizon to two thirds of Earth's, enough to redden it; low haze hides far ground.
const homeAir: Atmosphere = {
    top: 60_000,
    lowest: 0,
    rayleigh: [earthRayleigh[0] * 2.4, earthRayleigh[1] * 2.4, earthRayleigh[2] * 2.4],
    rayleighHeight: 4000,
    // Earth's ozone takes about a third as much green out of a vertical ray as the gas scatters.
    ozone: [3.6e-6, 10.4e-6, 0.5e-6],
    mie: [9e-6, 9e-6, 9e-6],
    mieAbsorb: [1e-6, 1e-6, 1e-6],
    mieHeight: 1200,
    mieShape: [0.76, 0.76, 0.76],
    sunPower: 7.5,
    glow: 0.25,
    clouds: { more: 0 },
};

// The desert planet's air is thin but dusty, like Mars's: little gas, and fine reddish dust that
// absorbs blue and scatters red broadly, so the day sky is butterscotch, but scatters blue
// tightly forward, so the sky round a low sun turns blue.
const desertAir: Atmosphere = {
    top: 60_000,
    lowest: 2000,
    rayleigh: [earthRayleigh[0] * 0.03, earthRayleigh[1] * 0.03, earthRayleigh[2] * 0.03],
    rayleighHeight: 9000,
    ozone: [0, 0, 0],
    mie: [6.6e-5, 2.8e-5, 1.8e-5],
    mieAbsorb: [0.4e-5, 4.2e-5, 5.2e-5],
    mieHeight: 10_000,
    mieShape: [0.45, 0.65, 0.9],
    sunPower: 14,
    glow: 0.1,
    clouds: null,
};

// The ocean world's air is Home's, a little hazier over the water and cloudier.
const oceanAir: Atmosphere = { ...homeAir, mie: [1.2e-5, 1.25e-5, 1.3e-5], clouds: { more: 0.035 } };

// The ice world's air is thin and clean but for a little ice dust near the ground: a pale, bright sky.
const iceAir: Atmosphere = {
    top: 50_000,
    lowest: 3000,
    rayleigh: [earthRayleigh[0] * 1.1, earthRayleigh[1] * 1.1, earthRayleigh[2] * 1.05],
    rayleighHeight: 5000,
    ozone: [0.4e-6, 0.8e-6, 0],
    mie: [1.4e-5, 1.5e-5, 1.6e-5],
    mieAbsorb: [0, 0, 0],
    mieHeight: 1600,
    mieShape: [0.8, 0.8, 0.8],
    sunPower: 10,
    glow: 0.5,
    clouds: null,
};

// The volcanic world's air is thick with sulphur, which takes the blue out of the light: a sour
// yellow haze that lies low, so far mountains stand in it and the zenith is dark.
const sulphurAir: Atmosphere = {
    top: 50_000,
    lowest: 3000,
    rayleigh: [earthRayleigh[0] * 0.5, earthRayleigh[1] * 0.5, earthRayleigh[2] * 0.3],
    rayleighHeight: 6000,
    ozone: [0, 0, 0],
    mie: [3.4e-5, 2.9e-5, 1.2e-5],
    mieAbsorb: [0.4e-5, 0.9e-5, 3e-5],
    mieHeight: 3800,
    mieShape: [0.62, 0.62, 0.7],
    sunPower: 9,
    glow: 0.2,
    clouds: null,
};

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
    /** Its rock types. */
    stones: StoneSet;
}

// The spin axis leans from +y towards +z, so the jump spot over +y sits at a middle latitude
// rather than on an ice cap.
function planet(name: string, index: number, position: WorldVec, radius: number, seed: number, relief: number, gravity: number, air: number, look: Look, atmosphere: Atmosphere | null = null): Planet
{
    const lean = look.tilt * Math.PI / 180;
    const axis = [0, Math.cos(lean), Math.sin(lean)] as const;
    const terrain = makeTerrain({ radius, seed, relief, kind: look.kind, seaLevel: look.seaLevel, axis, stones: look.stones });
    if (features.settlements && look.kind !== "gas") {terrain.groundwork = settlementsOf(terrain).groundwork;}
    return { name, index, position, radius, terrain, gravity, air, atmosphere };
}

const toSun = sunBearing(startSunAngle);
const homeCentre = { x: -toSun.x * sunDistance, y: -toSun.y * sunDistance, z: -toSun.z * sunDistance };

// A world position given from the home planet's centre, in metres.
function fromHome(x: number, y: number, z: number): WorldVec
{
    return { x: homeCentre.x + x, y: homeCentre.y + y, z: homeCentre.z + z };
}

/** The sun, at the world frame's origin until T moves it. Its disc is drawn at 0.7° across, larger than real. */
export const sun: Star = { position: { x: 0, y: 0, z: 0 }, radius: 120_000_000 };

/** The Earth-like home planet: the flight spike's 600 km world, with seas covering about two thirds of it. */
export const home = planet("Home", 0, homeCentre, 600_000, 20_395_831, 1, 9.81, 1, { kind: "earth", seaLevel: 250, tilt: 50, stones: "home" }, homeAir);
/** The home planet's airless, cratered moon, 40,000 km away. */
export const moon = planet("Moon", 1, { x: homeCentre.x + 28_000_000, y: homeCentre.y + 6_000_000, z: homeCentre.z - 28_000_000 }, 170_000, 7_310_442, 0.6, 1.6, 0, { kind: "moon", seaLevel: null, tilt: 30, stones: "moon" });
/** The red desert planet with a thin atmosphere, about 3 million km away and further from the sun. */
export const desert = planet("Desert", 2, { x: homeCentre.x - 1_400_000_000, y: homeCentre.y - 1_900_000_000, z: homeCentre.z + 1_800_000_000 }, 480_000, 91_806_127, 0.8, 3.7, 0.3, { kind: "desert", seaLevel: null, tilt: 35, stones: "desert" }, desertAir);

/** The ice world, further from the sun: sheets of ice cut by crevasses, and frozen seas. */
export const ice = planet("Ice", 3, fromHome(-3.2e9, -1.1e9, -1.9e9), 420_000, 55_170_263, 0.5, 4.6, 0.4, { kind: "ice", seaLevel: -120, tilt: 40, stones: "ice" }, iceAir);
/** The volcanic world, nearer the sun: black basalt cut by channels of lava, which also stands in its basins. */
export const volcanic = planet("Lava", 4, fromHome(1.9e9, 1.2e9, 1.6e9), 450_000, 33_094_511, 0.7, 6.8, 0.7, { kind: "volcanic", seaLevel: -420, tilt: 25, stones: "volcanic" }, sulphurAir);
/** The ocean world: the home planet's kind of ground under a sea so high that only its mountains stand out of it, as chains of islands. As large as the home planet, as src/clouds.ts needs. */
export const ocean = planet("Ocean", 5, fromHome(1.5e9, -1.3e9, -2.1e9), home.radius, 64_829_377, 0.5, 9.2, 1.1, { kind: "earth", seaLevel: 700, tilt: 58, stones: "ocean" }, oceanAir);

/** The gas giant's rings, which lie in the plane of its equator: their inner and outer edge in its radii. */
export const rings = { inner: 1.28, outer: 2.35 } as const;
const giantCentre = fromHome(-5.2e9, -2.6e9, 3.4e9);
const giantOffset = (x: number, y: number, z: number): WorldVec => ({ x: giantCentre.x + x, y: giantCentre.y + y, z: giantCentre.z + z });
/** The gas giant's cratered moon, near enough for the giant to fill a good part of its sky, and above the plane of the rings. */
export const innerMoon = planet("Inner Moon", 6, giantOffset(15_000_000, 11_000_000, 13_000_000), 140_000, 12_706_981, 0.7, 1.4, 0, { kind: "moon", seaLevel: null, tilt: 20, stones: "moon" });
/** Its frozen moon further out. */
export const outerMoon = planet("Outer Moon", 7, giantOffset(-38_000_000, 13_000_000, -20_000_000), 190_000, 48_213_077, 0.6, 1.9, 0, { kind: "ice", seaLevel: null, tilt: 45, stones: "ice" });
/** The ringed gas giant, 6.7 million km away. */
export const giant = planet("Giant", 8, giantCentre, 5_000_000, 90_125_633, 0, 14, 0, { kind: "gas", seaLevel: null, tilt: 27, stones: "moon" });

/** Every body the ship can fly to, in index order; the gas giant comes last. */
export const planets: readonly Planet[] = features.outerWorlds ? [home, moon, desert, ice, volcanic, ocean, innerMoon, outerMoon, giant] : [home, moon, desert];
/** Those with ground to land on, at the same indexes. */
export const landable: readonly Planet[] = planets.filter(({ terrain }) => terrain.kind !== "gas");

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

/** From further above the ground than this, in metres, its height is taken at a spacing in metres that leaves out road beds, a few metres here or there: working out roads takes too long for a ship in a hurry. */
const roadsSeenFrom = 3000;
const coarseSpacing = 30;

/** The ground's height above a body's radius, in metres, in the direction of a world position. */
export function groundHeight(body: Planet, position: WorldVec): number
{
    const { x, y, z } = relative(body, position);
    const r = Math.hypot(x, y, z);
    const at = [x / r, y / r, z / r] as const;
    if (r - body.radius > roadsSeenFrom)
    {
        const height = heightAt(body.terrain, ...at, coarseSpacing);
        if (r - body.radius - height > roadsSeenFrom) {return height;}
    }
    return heightAt(body.terrain, ...at, body.terrain.finestSpacing);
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

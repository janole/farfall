import { length, materialEmissive, mix, smoothstep, uniform, uv, vec2 } from "three/tsl";
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardNodeMaterial, Sprite, SpriteNodeMaterial, Vector3 } from "three/webgpu";

import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { shipFinish } from "./ship-light.ts";
import type { Chart } from "./ship-paint.ts";
import { paintShip, paintUV } from "./ship-paint.ts";

// Nose along -z, up along +y. Parts share a mesh per finish, including the lights
// recessed in the engine bells. Only trails and glare need to move independently.

/** A cross-section of a lofted body: its half-width and half-height at a distance along z, in metres. */
interface Station {
    z: number;
    width: number;
    height: number;
    /** How far the section's centre sits above the body's axis. */
    lift?: number;
}

/** A wing or fin, from its root at the hull out to its tip; mirrored across the hull. */
interface Panel {
    /** The root's leading edge. */
    root: readonly [number, number, number];
    rootChord: number;
    tipChord: number;
    span: number;
    /** How far back the tip's leading edge sits behind the root's. */
    sweep: number;
    /** The angle of the span above the horizontal, in degrees: 0 is a flat wing, 90 an upright fin. */
    angle: number;
    thickness: number;
    crank?: number;
    surface: Surface;
}

/** An engine's nozzle exit, and the nacelle in front of it when it hangs outside the hull. */
interface Engine {
    at: readonly [number, number, number];
    radius: number;
    /** The nacelle's length, or 0 for a nozzle set into the hull. */
    pod: number;
    pair: boolean;
}

/** One kind of ship: the numbers the generator builds it from. */
interface ShipDesign {
    hull: { stations: Station[]; exponent: number };
    canopy: Station[];
    panels: Panel[];
    engines: Engine[];
    /** How long the thrust trail is at full throttle, in metres. */
    trail: number;
    /** Where the wingtip lights sit, on the right; the left one is the mirror image. */
    wingtip: readonly [number, number, number];
    strobe: Strobe;
    palette: { hull: Role; trim: Role; glow: Role };
    /** How much bigger than its tables the ship is built. */
    scale: number;
}

/** The flashing light on top: where it sits, its colour and its rhythm, so each design blinks its own way. */
interface Strobe {
    at: readonly [number, number, number];
    role: Role;
    /** Flashes in a row, then a pause to the end of the period, in seconds. */
    flashes: number;
    period: number;
}

type Surface = "hull" | "trim" | "metal" | "canopy" | "dark" | "lit";
type Point = readonly [number, number, number];

/** The ship designs: the player's and the enemy types. */
export type ShipDesignName = "kestrel" | "raider" | "brute" | "wasp";

const designs: Record<ShipDesignName, ShipDesign> = {
    // The player's ship: a slim fuselage, swept wings with a little dihedral, twin canted fins and
    // twin engines.
    kestrel: {
        hull: {
            exponent: 2.4,
            stations: [
                { z: -7.6, width: 0.19, height: 0.1 },
                { z: -5.4, width: 0.38, height: 0.32 },
                { z: -3, width: 0.95, height: 0.7, lift: 0.05 },
                { z: 0, width: 1.35, height: 0.85, lift: 0.05 },
                { z: 3, width: 1.5, height: 0.75 },
                { z: 4.9, width: 0.79, height: 0.53 },
            ],
        },
        canopy: [
            { z: -3.6, width: 0.05, height: 0.05, lift: 0.55 },
            { z: -2.6, width: 0.59, height: 0.59, lift: 0.7 },
            { z: -0.8, width: 0.64, height: 0.71, lift: 0.75 },
            { z: 0.6, width: 0.2, height: 0.12, lift: 0.75 },
        ],
        panels: [
            { root: [0.68, -0.07, -2.95], rootChord: 7.35, tipChord: 1.7, span: 5.05, sweep: 5.97, angle: 4, thickness: 0.57, crank: 1.6, surface: "hull" },
            { root: [1.32, 0.42, 1.48], rootChord: 3.49, tipChord: 1.19, span: 2.45, sweep: 2.85, angle: 49, thickness: 0.26, surface: "hull" },
            { root: [1.36, -0.37, 2.6], rootChord: 2.24, tipChord: 1, span: 1.52, sweep: 1.65, angle: -24, thickness: 0.2, surface: "metal" },
            { root: [0.45, -0.09, -4.15], rootChord: 2.63, tipChord: 0.48, span: 1.82, sweep: 2.36, angle: -5, thickness: 0.2, surface: "trim" },
        ],
        engines: [{ at: [1.41, 0, 5.84], radius: 0.73, pod: 7.3, pair: true }],
        trail: 5,
        wingtip: [5.72, 0.29, 4.77],
        strobe: { at: [0, 0.88, 4.2], role: "navStrobe", flashes: 1, period: 1.2 },
        palette: { hull: "ship", trim: "shipTrim", glow: "shipGlow" },
        scale: 1,
    },
    // Interceptor: a long needle with short forward-swept wings and canted blades and one big engine.
    raider: {
        hull: {
            exponent: 2,
            stations: [
                { z: -8, width: 0.04, height: 0.04 },
                { z: -6, width: 0.35, height: 0.32 },
                { z: -2, width: 0.75, height: 0.6 },
                { z: 2.5, width: 0.95, height: 0.8 },
                { z: 5.4, width: 1, height: 0.85 },
            ],
        },
        canopy: [
            { z: -4.4, width: 0.04, height: 0.04, lift: 0.4 },
            { z: -3.4, width: 0.32, height: 0.28, lift: 0.55 },
            { z: -1.8, width: 0.3, height: 0.25, lift: 0.6 },
        ],
        panels: [
            { root: [0.55, 0, 1.2], rootChord: 3.72, tipChord: 2.38, span: 3.28, sweep: -3.2, angle: -19, thickness: 0.48, surface: "hull" },
            { root: [0.5, 0, -4.6], rootChord: 1.4, tipChord: 0.5, span: 1.2, sweep: 0.8, angle: 0, thickness: 0.12, surface: "trim" },
            { root: [0.68, 0.46, 1.05], rootChord: 3.7, tipChord: 1.24, span: 2.78, sweep: 3.25, angle: 52, thickness: 0.29, surface: "hull" },
        ],
        engines: [{ at: [0, 0, 6.35], radius: 0.97, pod: 5, pair: false }],
        trail: 14,
        wingtip: [3.65, -1.07, 0.4],
        strobe: { at: [0, 1.3, 3.9], role: "raiderGlow", flashes: 2, period: 0.8 },
        palette: { hull: "raiderHull", trim: "raiderTrim", glow: "raiderGlow" },
        scale: 1,
    },
    // Gunship: a broad, blunt hull, stubby wings with drooping tips, inward fins and four engines.
    brute: {
        hull: {
            exponent: 4,
            stations: [
                { z: -6.4, width: 0.9, height: 0.5, lift: -0.2 },
                { z: -5.4, width: 1.6, height: 0.95 },
                { z: -1, width: 2.3, height: 1.3, lift: 0.1 },
                { z: 3.5, width: 2.4, height: 1.2 },
                { z: 5.24, width: 1.95, height: 1.03 },
            ],
        },
        canopy: [
            { z: -5, width: 0.3, height: 0.2, lift: 0.95 },
            { z: -4.2, width: 0.95, height: 0.42, lift: 1.05 },
            { z: -2.6, width: 0.9, height: 0.38, lift: 1.15 },
            { z: -1.6, width: 0.5, height: 0.15, lift: 1.2 },
        ],
        panels: [
            { root: [2.1, -0.2, 0], rootChord: 4.2, tipChord: 2.6, span: 2.6, sweep: 1.2, angle: 0, thickness: 0.45, surface: "hull" },
            { root: [4.6, -0.2, 1.1], rootChord: 2.6, tipChord: 1.4, span: 1.4, sweep: 0.9, angle: -55, thickness: 0.3, surface: "trim" },
            { root: [1.87, 0.68, 0.22], rootChord: 4.31, tipChord: 2.4, span: 1.58, sweep: 2.41, angle: 110, thickness: 0.48, surface: "hull" },
        ],
        engines: [
            { at: [0.96, 0.23, 5.99], radius: 0.65, pod: 0, pair: true },
            { at: [3.54, -0.12, 4.96], radius: 0.69, pod: 7.1, pair: true },
        ],
        trail: 9,
        wingtip: [5.4, -1.35, 2.6],
        strobe: { at: [0, 1.42, 3.9], role: "bruteGlow", flashes: 1, period: 2.4 },
        palette: { hull: "bruteHull", trim: "bruteTrim", glow: "bruteGlow" },
        scale: 1.28,
    },
    // Light fighter: a short pod, gull wings with engines on them and fins at the tips.
    wasp: {
        hull: {
            exponent: 2.2,
            stations: [
                { z: -4.6, width: 0.05, height: 0.05, lift: -0.1 },
                { z: -3.6, width: 0.6, height: 0.5 },
                { z: -1, width: 1, height: 0.8, lift: 0.1 },
                { z: 1.8, width: 0.9, height: 0.7 },
                { z: 3.4, width: 0.35, height: 0.3 },
            ],
        },
        canopy: [
            { z: -2.8, width: 0.05, height: 0.05, lift: 0.5 },
            { z: -1.8, width: 0.5, height: 0.42, lift: 0.7 },
            { z: -0.2, width: 0.45, height: 0.38, lift: 0.75 },
            { z: 0.8, width: 0.1, height: 0.1, lift: 0.7 },
        ],
        panels: [
            { root: [0.8, 0.1, -0.6], rootChord: 2.8, tipChord: 2.2, span: 2.4, sweep: 0.4, angle: 25, thickness: 0.24, surface: "hull" },
            { root: [2.95, 1.1, -0.2], rootChord: 2.2, tipChord: 1.6, span: 3, sweep: 0.6, angle: -20, thickness: 0.32, surface: "hull" },
            { root: [6.27, -0.95, 0.2], rootChord: 1.8, tipChord: 0.8, span: 2.6, sweep: 1, angle: 114, thickness: 0.21, surface: "hull" },
        ],
        engines: [{ at: [2.95, 0.92, 3.4], radius: 0.63, pod: 5.8, pair: true }],
        trail: 10,
        wingtip: [5.22, 1.43, 1.97],
        strobe: { at: [0, 0.73, 2.6], role: "waspGlow", flashes: 3, period: 1.5 },
        palette: { hull: "waspHull", trim: "waspTrim", glow: "waspGlow" },
        scale: 1,
    },
};

/** Every design, the player's first. */
export const shipDesignNames = Object.keys(designs) as ShipDesignName[];

/** How many sides a hull section has. */
const hullSides = 24;
const engineSides = 20;
/** How much of the glow and trail shows at zero throttle. */
const idleGlow = 0.25;
/** How bright the trail's base is against the glow's colour; it adds up where it overlaps itself. */
const trailBrightness = 0.3;
/** How wide the engine glare is against the nozzle, and the smallest angle it covers on screen. */
const glareSize = 3.6;
const glareAngle = 0.006;
/** The smallest angle a running light covers on screen, in radians: a few pixels at any distance. */
const lightAngle = 0.005;
/** How long a strobe flash lasts and the time from one flash to the next in a row, in seconds. */
const strobeFlash = 0.07;
const strobeGap = 0.18;

// Triangles grouped by surface; each is wound so it faces away from a point inside the part, or
// towards it for the inside of a nozzle.
interface Part {
    positions: number[];
    normals: number[];
    uv: number[];
    chart: Map<Vector3, [number, number]>;
    smooth: Map<Vector3, Vector3>;
}

type Triangles = Record<Surface, Part>;

function part(): Part
{
    return { positions: [], normals: [], uv: [], chart: new Map(), smooth: new Map() };
}

const [ab, ac, normal, middle] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];

// An item of a list, counting round past its end.
function at<T>(list: readonly T[], i: number): T
{
    const item = list[i % list.length];
    if (item === undefined) {throw new Error("The list is empty.");}
    return item;
}

function triangle(out: Part, p: Vector3, q: Vector3, r: Vector3, inside: Vector3, inward = false): void
{
    normal.crossVectors(ab.subVectors(q, p), ac.subVectors(r, p));
    if (normal.lengthSq() < 1e-12) {return;}
    middle.copy(p).add(q).add(r).divideScalar(3).sub(inside);
    const flip = (normal.dot(middle) < 0) !== inward;
    normal.normalize();
    if (flip) {normal.negate();}
    for (const corner of flip ? [p, r, q] : [p, q, r])
    {
        const n = out.smooth.get(corner) ?? normal;
        out.uv.push(...(out.chart.get(corner) ?? [0, 0]));
        out.positions.push(corner.x, corner.y, corner.z);
        out.normals.push(n.x, n.y, n.z);
    }
}

function quad(out: Part, a: Vector3, b: Vector3, c: Vector3, d: Vector3, inside: Vector3, inward = false): void
{
    triangle(out, a, b, c, inside, inward);
    triangle(out, a, c, d, inside, inward);
}

// A superellipse section's corners: rounder for an exponent of 2, boxier above it.
function section(station: Station, exponent: number, sides: number, x: number, y: number): Vector3[]
{
    const corners: Vector3[] = [];
    for (let i = 0; i < sides; i++)
    {
        const angle = i / sides * 2 * Math.PI - Math.PI / 2;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        corners.push(new Vector3(
            x + station.width * Math.sign(c) * Math.abs(c) ** (2 / exponent),
            y + (station.lift ?? 0) + station.height * Math.sign(s) * Math.abs(s) ** (2 / exponent),
            station.z,
        ));
    }
    return corners;
}

// A closed body through its stations, capped at both ends.
function loft(out: Part, stations: Station[], exponent: number, sides: number, x = 0, y = 0, painted = false): void
{
    const rings = stations.map(station => section(station, exponent, sides, x, y));
    const centres = stations.map(station => new Vector3(x, y + (station.lift ?? 0), station.z));
    // Tangents around and along the loft avoid bias from the long diagonals of the triangles.
    for (const [k, ring] of rings.entries())
    {
        const before = at(rings, Math.max(k - 1, 0));
        const after = at(rings, Math.min(k + 1, rings.length - 1));
        for (const [i, corner] of ring.entries())
        {
            const around = at(ring, i + 1).clone().sub(at(ring, i + sides - 1));
            const along = at(after, i).clone().sub(at(before, i));
            out.smooth.set(corner, around.cross(along).normalize());
        }
    }
    for (let k = 0; k + 1 < rings.length; k++)
    {
        const [near, far] = [at(rings, k), at(rings, k + 1)];
        const inside = at(centres, k).clone().lerp(at(centres, k + 1), 0.5);
        for (let i = 0; i < sides; i++)
        {
            if (painted)
            {
                for (const j of [i, i + 1])
                {
                    out.chart.set(at(near, j), paintUV("body", j / sides, k / (rings.length - 1)));
                    out.chart.set(at(far, j), paintUV("body", j / sides, (k + 1) / (rings.length - 1)));
                }
            }
            quad(out, at(near, i), at(near, i + 1), at(far, i + 1), at(far, i), inside);
        }
    }
    out.smooth.clear();
    for (const end of [0, rings.length - 1])
    {
        const [ring, centre] = [at(rings, end), at(centres, end)];
        if (painted)
        {
            const station = at(stations, end);
            for (const v of [...ring, centre])
            {
                out.chart.set(v, paintUV("stern", 0.5 + (v.x - x) / (2 * station.width), 0.5 - (v.y - centre.y) / (2 * station.height)));
            }
        }
        const inside = centre.clone().setZ(centre.z + (end === 0 ? 1 : -1));
        for (let i = 0; i < sides; i++) {triangle(out, centre, at(ring, i), at(ring, i + 1), inside);}
    }
}

// Wrap each airfoil in a separate leading edge, painted skin and split trailing edge.
function panel(parts: Triangles, p: Panel, side: number): void
{
    const radians = p.angle * Math.PI / 180;
    const along = new Vector3(Math.cos(radians) * side, Math.sin(radians), 0);
    const across = new Vector3(-Math.sin(radians) * side, Math.cos(radians), 0);
    const base = new Vector3(p.root[0] * side, p.root[1], p.root[2]);
    const chart: Chart = Math.abs(p.angle) > 40 ? "fin" : "wing";
    const profile = [[0, 0], [0.07, 0.39], [0.33, 0.5], [0.84, 0.36], [0.87, 0.26], [0.98, 0.24], [1, 0],
        [0.98, -0.24], [0.87, -0.26], [0.84, -0.36], [0.33, -0.5], [0.07, -0.39]] as const;
    const finishes: Surface[] = ["metal", p.surface, p.surface, "dark", "metal", "dark"];
    const chord = (t: number): Vector3[] => profile.map(([v, h]) =>
    {
        const point = base.clone().addScaledVector(along, p.span * t).addScaledVector(across, p.thickness * h * (1 - 0.48 * t));
        if (p.crank)
        {
            point.z += Math.min(t, 1 - t) * p.crank * (0.81 * v - 1);
        }
        point.z += p.sweep * t + v * (p.rootChord + t * (p.tipChord - p.rootChord));
        parts.hull.chart.set(point, paintUV(chart, t, v));
        return point;
    });
    let root = chord(0);
    for (const t of [0.58, 0.95, 1])
    {
        const tip = chord(t);
        const inside = at(root, 2).clone().lerp(at(tip, 10), 0.5);
        for (let i = 0; i < profile.length; i++)
        {
            const edge = Math.min(i, profile.length - 1 - i);
            const finish = t === 1 ? "trim" : at(finishes, edge);
            quad(parts[finish], at(root, i), at(root, i + 1), at(tip, i + 1), at(tip, i), inside);
            if (t === 0.58) {triangle(parts.metal, at(root, 0), at(root, i), at(root, i + 1), inside);}
            if (t === 1) {triangle(parts.trim, at(tip, 0), at(tip, i), at(tip, i + 1), inside);}
        }
        root = tip;
    }
}

// A stepped dorsal heat exchanger follows the taper behind the canopy.
function spine(parts: Triangles, design: ShipDesign): void
{
    const stations = design.hull.stations;
    const end = at(stations, stations.length - 1);
    const start = at(stations, stations.length - 2);
    const width = Math.min(start.width * 0.32, end.width * 0.78);
    const deck = (t: number, size: number): Station => ({
        z: start.z + t * (end.z - start.z),
        width: width * size,
        height: 0.16 * size,
        lift: start.height + t * (end.height - start.height),
    });
    loft(parts.dark, [deck(-0.2, 0.8), deck(0, 1), deck(1.05, 0.84)], 5, 12);
    for (let i = 0; i < 6; i++)
    {
        const t = i / 6;
        loft(parts.metal, [deck(t, 1), deck(t + 0.11, 1.24)], 4, 8);
    }
    loft(parts.lit, [deck(1.05, 0.43), deck(1.07, 0.41)], 5, 8);
}

// Concentric sleeves leave gaps between the ceramic shroud, vanes and hot throat.
function engine(parts: Triangles, e: Engine): void
{
    const [x, y, z] = e.at;
    const r = e.radius;
    const band = (depth: number, radius: number): Station => ({ z: z - r * depth, width: radius * r, height: radius * r });
    if (e.pod > 0)
    {
        const inlet = e.pod / r;
        loft(parts.hull, [band(inlet, 0.73), band(inlet - 0.4, 1.04), band(inlet * 0.6, 1.29),
            band(1.78, 1.29), band(1.57, 1.19)], 3, 16, x, y, true);
        for (const side of [-1, 1])
        {
            const rail = (depth: number, size: number): Station => ({
                z: z - r * depth, width: size * r * 0.19, height: size * r * 0.16,
                lift: r * 1.15,
            });
            const offset = x + side * r * 0.51;
            loft(parts.metal, [rail(3.9, 0.25), rail(2.98, 1), rail(1.22, 1), rail(0.99, 0.63)], 4, 8, offset, y);
            loft(parts.trim, [rail(1.88, 1.06), rail(1.55, 1.06)], 4, 8, offset, y);
            loft(parts.lit, [rail(1, 0.3), rail(0.97, 0.31)], 4, 8, offset, y);
        }
        loft(parts.dark, [band(inlet + 0.03, 0.63), band(inlet - 0.1, 0.68)], 3, 16, x, y);
    }
    loft(parts.dark, [band(1.83, 1.12), band(0.66, 1.05)], 2, engineSides, x, y);
    loft(parts.trim, [band(1.53, 1.2), band(1.33, 1.18)], 2.6, engineSides, x, y);
    loft(parts.metal, [band(1.3, 1.16), band(1.04, 1.12)], 2.6, engineSides, x, y);
    const ring = (depth: number, radius: number): Vector3[] => section(band(depth, radius), 2, engineSides, x, y);
    const axis = new Vector3(x, y, z - r * 0.5);
    const behind = new Vector3(x, y, z - r * 2);
    const shoulder = ring(1, 1.14);
    const lip = ring(0, 0.98);
    const mouth = ring(0, 0.85);
    const collar = ring(0.72, 1.15);
    const rim = ring(0.12, 1.015);
    const liner = ring(0.17, 0.78);
    const hot = ring(0.22, 0.68);
    const core = ring(0.48, 0.52);
    const floor = new Vector3(x, y, z - r * 0.57);
    // The core interpolates heat from the centre to the lip in the first UV channel.
    parts.lit.chart.set(floor, [1, 0]);
    for (let i = 0; i < engineSides; i++)
    {
        const j = i + 1;
        const vane = i % 2 ? parts.metal : parts.dark;
        quad(parts.metal, at(shoulder, i), at(shoulder, j), at(collar, j), at(collar, i), axis);
        quad(vane, at(collar, i), at(collar, j), at(rim, j), at(rim, i), axis);
        quad(i % 5 === 2 ? parts.trim : parts.dark, at(rim, i), at(rim, j), at(lip, j), at(lip, i), axis);
        quad(parts.metal, at(lip, i), at(lip, j), at(mouth, j), at(mouth, i), behind);
        quad(vane, at(mouth, i), at(mouth, j), at(liner, j), at(liner, i), axis, true);
        quad(i % 5 === 2 ? parts.metal : parts.lit, at(liner, i), at(liner, j), at(hot, j), at(hot, i), behind);
        quad(vane, at(hot, i), at(hot, j), at(core, j), at(core, i), axis, true);
        triangle(parts.lit, floor, at(core, i), at(core, j), behind);
    }
}

function geometry({ positions, normals, uv }: Part): BufferGeometry
{
    const result = new BufferGeometry();
    result.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    result.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
    result.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
    return result;
}

// The thrust trail: an open cone one metre long behind the exit, bright at its base and fading to
// nothing at its tip, faster than linearly so its far half is only a wisp; scaled along z by the
// throttle.
function trailGeometry(radius: number): BufferGeometry
{
    const positions: number[] = [];
    const colours: number[] = [];
    const rings = 6;
    const ring = (k: number, i: number): number[] =>
    {
        const t = k / rings;
        const angle = i / engineSides * 2 * Math.PI;
        return [Math.cos(angle) * radius * (1 - t), Math.sin(angle) * radius * (1 - t), t];
    };
    for (let k = 0; k < rings; k++)
    {
        const [near, far] = [(1 - k / rings) ** 3, (1 - (k + 1) / rings) ** 3];
        for (let i = 0; i < engineSides; i++)
        {
            const [a, b, c, d] = [ring(k, i), ring(k, i + 1), ring(k + 1, i + 1), ring(k + 1, i)];
            positions.push(...a, ...b, ...c, ...a, ...c, ...d);
            colours.push(...[near, near, far, near, far, far].flatMap(v => [v, v, v]));
        }
    }
    const result = new BufferGeometry();
    result.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    result.setAttribute("color", new BufferAttribute(new Float32Array(colours), 3));
    return result;
}

// A round, soft, additive glare with a hot core; it never writes depth, so it never hides what is
// behind it.
/** A soft additive light for engines and beacons. */
export function glareMaterial(role: Role): SpriteNodeMaterial
{
    const material = new SpriteNodeMaterial({ color: color(role), transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false });
    material.opacityNode = smoothstep(0.5, 0, length(uv().sub(vec2(0.5)))).pow(2);
    return material;
}

// Whether a strobe is lit at a time: a row of short flashes, then dark to the end of its period.
function strobeLit(strobe: Strobe, time: number): boolean
{
    const phase = time % strobe.period;
    return phase < strobe.flashes * strobeGap && phase % strobeGap < strobeFlash;
}

/** A ship on screen: its model, and what moves on it each frame. */
export interface ShipModel {
    object: Group;
    /** Sets the engines from a throttle (-1 to 1), the strobe from the scene clock's seconds and the lights' size from the camera's distance. */
    update: (throttle: number, time: number, distance: number) => void;
}

/** What every ship of a design shares, since building the parts and painting them holds up a frame. */
interface Build {
    surfaces: { geometry: BufferGeometry; material: MeshStandardNodeMaterial }[];
    exits: Engine[];
}

const builds = new Map<ShipDesignName, Build>();
const lamps = new Map<Role, SpriteNodeMaterial>();

function buildOf(name: ShipDesignName): Build
{
    const known = builds.get(name);
    if (known) {return known;}
    const built = build(designs[name]);
    builds.set(name, built);
    return built;
}

function lampMaterial(role: Role): SpriteNodeMaterial
{
    const known = lamps.get(role);
    if (known) {return known;}
    const material = glareMaterial(role);
    material.color.multiplyScalar(7);
    lamps.set(role, material);
    return material;
}

function build(design: ShipDesign): Build
{
    const parts: Triangles = { hull: part(), trim: part(), metal: part(), canopy: part(), dark: part(), lit: part() };
    loft(parts.hull, design.hull.stations, design.hull.exponent, hullSides, 0, 0, true);
    loft(parts.canopy, design.canopy, 2, hullSides);
    for (const station of design.canopy.slice(1, -1))
    {
        const arch = { ...station, width: station.width + 0.035, height: station.height + 0.035 };
        loft(parts.metal, [{ ...arch, z: arch.z - 0.05 }, { ...arch, z: arch.z + 0.05 }], 2, hullSides);
    }
    spine(parts, design);
    for (const p of design.panels)
    {
        panel(parts, p, 1);
        panel(parts, p, -1);
    }
    const [tipX, tipY, tipZ] = design.wingtip;
    for (const x of [-tipX, tipX])
    {
        loft(parts.metal, [
            { z: tipZ - 2.54, width: 0.04, height: 0.04 },
            { z: tipZ - 1.6, width: 0.14, height: 0.15 },
            { z: tipZ - 0.21, width: 0.15, height: 0.16 },
            { z: tipZ - 0.05, width: 0.11, height: 0.09 },
        ], 3, 8, x, tipY);
        loft(parts.trim, [
            { z: tipZ - 0.66, width: 0.16, height: 0.17 },
            { z: tipZ - 0.46, width: 0.16, height: 0.17 },
        ], 3, 8, x, tipY);
    }
    const exits: Engine[] = design.engines.flatMap(e => (e.pair ? [e, { ...e, at: [-e.at[0], e.at[1], e.at[2]] as const }] : [e]));
    for (const e of exits) {engine(parts, e);}

    const materials: Record<Surface, MeshStandardNodeMaterial> = {
        hull: shipFinish(design.palette.hull, 0.34, 0.42),
        trim: shipFinish(design.palette.trim, 0.28, 0.32),
        metal: shipFinish("shipMetal", 0.24, 0.84),
        canopy: shipFinish("shipCanopy", 0.1, 0.65),
        lit: new MeshStandardNodeMaterial({ emissive: color(design.palette.glow), emissiveIntensity: 1.35, color: color("shipDark") }),
        dark: new MeshStandardNodeMaterial({ color: color("shipDark"), roughness: 0.9 }),
    };
    const hot = uniform(new Color(color("shipCore")));
    materials.lit.emissiveNode = mix(materialEmissive, hot.mul(3), smoothstep(0, 0.78, uv().x));
    paintShip(materials.hull, design.palette.hull, design.palette.trim);
    const used = (Object.keys(parts) as Surface[]).filter(surface => parts[surface].positions.length > 0);
    return { surfaces: used.map(surface => ({ geometry: geometry(parts[surface]), material: materials[surface] })), exits };
}

/** A new ship model of a design, centred on its own origin, nose along -z. */
export function makeShipModel(name: ShipDesignName): ShipModel
{
    const design = designs[name];
    const { surfaces, exits } = buildOf(name);
    // Everything hangs in one group scaled by the design, so screen-size floors divide by it.
    const object = new Group();
    object.scale.setScalar(design.scale);
    for (const surface of surfaces) {object.add(new Mesh(surface.geometry, surface.material));}

    const glow = new Color(color(design.palette.glow));
    const trailMaterial = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, forceSinglePass: true, fog: false });
    const exhaust = glareMaterial(design.palette.glow);
    const trails: Mesh[] = [];
    const glares: { sprite: Sprite; size: number }[] = [];
    for (const e of exits)
    {
        const trail = new Mesh(trailGeometry(e.radius * 0.5), trailMaterial);
        trail.position.set(...e.at);
        trail.position.z -= 0.3;
        // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- three's node materials are typed apart from their classes.
        const sprite = new Sprite(exhaust);
        sprite.position.set(...e.at);
        sprite.position.z += 0.03;
        trails.push(trail);
        glares.push({ sprite, size: e.radius * glareSize });
        object.add(trail, sprite);
    }

    const light = (role: Role, at: Point): Sprite =>
    {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- three's node materials are typed apart from their classes.
        const sprite = new Sprite(lampMaterial(role));
        sprite.position.set(...at);
        object.add(sprite);
        return sprite;
    };
    const tip = design.wingtip;
    const lights = [light("navRight", tip), light("navLeft", [-tip[0], tip[1], tip[2]])];
    const strobe = light(design.strobe.role, design.strobe.at);

    const update = (throttle: number, time: number, distance: number): void =>
    {
        const thrust = Math.max(0, throttle);
        const power = idleGlow + (1 - idleGlow) * thrust;
        trailMaterial.color.copy(glow).multiplyScalar(trailBrightness * power);
        exhaust.color.copy(glow).multiplyScalar(power * 2.45);
        for (const trail of trails) {trail.scale.z = design.trail * (0.08 + 0.92 * thrust);}
        const angle = distance / design.scale;
        for (const { sprite, size } of glares) {sprite.scale.setScalar(Math.max(size * (0.7 + 0.6 * thrust), angle * glareAngle * (0.7 + 0.3 * power)));}
        const lightSize = Math.max(0.35, angle * lightAngle);
        for (const sprite of lights) {sprite.scale.setScalar(lightSize);}
        strobe.scale.setScalar(lightSize * 1.6);
        strobe.visible = strobeLit(design.strobe, time);
    };
    update(0, 0, 0);
    return { object, update };
}

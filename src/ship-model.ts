import { length, smoothstep, uv, vec2 } from "three/tsl";
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardNodeMaterial, Sprite, SpriteNodeMaterial, Vector3 } from "three/webgpu";

import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { shipFinish } from "./ship-light.ts";

// Ships made in code, every design from the same generator: a hull lofted through superellipse
// sections, a canopy, wings and fins as faceted panels with a diamond section, engines with a
// nozzle, a glow and a thrust trail that grows with the throttle, and running lights. Nose along
// -z, up along +y, about 10 to 16 m long, centred on the origin. A design is only numbers, so
// the player's ship and the enemy types differ in proportions and palette alone.

/** A cross-section of a lofted body: its half-width and half-height at a distance along z, in metres. */
interface Station {
    z: number;
    width: number;
    height: number;
    /** How far the section's centre sits above the body's axis. */
    lift?: number;
}

/** A wing or fin, from its root at the hull out to its tip; mirrored when it is a pair. */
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
    pair: boolean;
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

type Surface = "hull" | "trim" | "metal" | "canopy" | "dark";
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
                { z: -7.6, width: 0.05, height: 0.05 },
                { z: -5.4, width: 0.38, height: 0.32 },
                { z: -3, width: 0.95, height: 0.7, lift: 0.05 },
                { z: 0, width: 1.35, height: 0.85, lift: 0.05 },
                { z: 3, width: 1.5, height: 0.75 },
                { z: 5.2, width: 1.25, height: 0.6 },
            ],
        },
        canopy: [
            { z: -3.6, width: 0.05, height: 0.05, lift: 0.55 },
            { z: -2.6, width: 0.45, height: 0.35, lift: 0.7 },
            { z: -0.8, width: 0.5, height: 0.4, lift: 0.75 },
            { z: 0.6, width: 0.2, height: 0.12, lift: 0.75 },
        ],
        panels: [
            { root: [1, -0.15, -0.8], rootChord: 5.4, tipChord: 1.3, span: 4.4, sweep: 3.6, angle: 5, thickness: 0.32, pair: true, surface: "hull" },
            { root: [0.7, 0.5, 2.4], rootChord: 2.6, tipChord: 0.9, span: 2, sweep: 1.7, angle: 70, thickness: 0.18, pair: true, surface: "trim" },
            { root: [1.4, -0.4, 2.9], rootChord: 1.6, tipChord: 0.7, span: 1.6, sweep: 0.8, angle: -10, thickness: 0.14, pair: true, surface: "hull" },
        ],
        engines: [{ at: [0.62, 0, 5.6], radius: 0.55, pod: 0, pair: true }],
        trail: 5,
        wingtip: [5.4, 0.25, 3.6],
        strobe: { at: [0, 0.75, 4.2], role: "navStrobe", flashes: 1, period: 1.2 },
        palette: { hull: "ship", trim: "shipTrim", glow: "shipGlow" },
        scale: 1,
    },
    // Interceptor: a long needle with short forward-swept wings and one big engine.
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
            { root: [0.7, 0, 1.2], rootChord: 3, tipChord: 1.6, span: 2.8, sweep: -1.2, angle: -15, thickness: 0.26, pair: true, surface: "trim" },
            { root: [0.5, 0, -4.6], rootChord: 1.4, tipChord: 0.5, span: 1.2, sweep: 0.8, angle: 0, thickness: 0.12, pair: true, surface: "trim" },
            { root: [0, 0.7, 2.6], rootChord: 2.6, tipChord: 0.8, span: 2.6, sweep: 2.4, angle: 90, thickness: 0.18, pair: false, surface: "trim" },
        ],
        engines: [{ at: [0, 0, 5.9], radius: 0.85, pod: 0, pair: false }],
        trail: 14,
        wingtip: [3.4, -0.72, 0.4],
        strobe: { at: [0, 3.35, 4.9], role: "raiderGlow", flashes: 2, period: 0.8 },
        palette: { hull: "raiderHull", trim: "raiderTrim", glow: "raiderGlow" },
        scale: 1,
    },
    // Gunship: a broad, blunt hull, stubby wings with drooping tips, one fin and four engines.
    brute: {
        hull: {
            exponent: 4,
            stations: [
                { z: -6.4, width: 0.9, height: 0.5, lift: -0.2 },
                { z: -5.4, width: 1.6, height: 0.95 },
                { z: -1, width: 2.3, height: 1.3, lift: 0.1 },
                { z: 3.5, width: 2.4, height: 1.2 },
                { z: 5.6, width: 1.9, height: 0.9 },
            ],
        },
        canopy: [
            { z: -5, width: 0.3, height: 0.2, lift: 0.95 },
            { z: -4.2, width: 0.95, height: 0.42, lift: 1.05 },
            { z: -2.6, width: 0.9, height: 0.38, lift: 1.15 },
            { z: -1.6, width: 0.5, height: 0.15, lift: 1.2 },
        ],
        panels: [
            { root: [2.1, -0.2, 0], rootChord: 4.2, tipChord: 2.6, span: 2.6, sweep: 1.2, angle: 0, thickness: 0.45, pair: true, surface: "hull" },
            { root: [4.6, -0.2, 1.1], rootChord: 2.6, tipChord: 1.4, span: 1.4, sweep: 0.9, angle: -55, thickness: 0.3, pair: true, surface: "trim" },
            { root: [0, 1.1, 2], rootChord: 3, tipChord: 1.2, span: 1.8, sweep: 1.5, angle: 90, thickness: 0.28, pair: false, surface: "trim" },
        ],
        engines: [
            { at: [0.85, 0.35, 5.9], radius: 0.5, pod: 0, pair: true },
            { at: [3.7, -0.2, 4.7], radius: 0.55, pod: 3.4, pair: true },
        ],
        trail: 9,
        wingtip: [5.4, -1.35, 2.6],
        strobe: { at: [0, 2.95, 3.9], role: "bruteGlow", flashes: 1, period: 2.4 },
        palette: { hull: "bruteHull", trim: "bruteTrim", glow: "bruteGlow" },
        scale: 1.35,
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
            { root: [0.8, 0.1, -0.6], rootChord: 2.8, tipChord: 2.2, span: 2.4, sweep: 0.4, angle: 25, thickness: 0.24, pair: true, surface: "hull" },
            { root: [2.95, 1.1, -0.2], rootChord: 2.2, tipChord: 1.6, span: 3, sweep: 0.6, angle: -20, thickness: 0.2, pair: true, surface: "trim" },
            { root: [5.75, -0.9, 0.2], rootChord: 1.8, tipChord: 0.8, span: 2.6, sweep: 1, angle: 92, thickness: 0.12, pair: true, surface: "hull" },
        ],
        engines: [{ at: [2.95, 0.75, 3], radius: 0.5, pod: 3.6, pair: true }],
        trail: 10,
        wingtip: [5.7, 1.75, 1.9],
        strobe: { at: [0, 1.25, 2.6], role: "waspGlow", flashes: 3, period: 1.5 },
        palette: { hull: "waspHull", trim: "waspTrim", glow: "waspGlow" },
        scale: 1,
    },
};

/** Every design, the player's first. */
export const shipDesignNames = Object.keys(designs) as ShipDesignName[];

/** How many sides a hull section has. */
const hullSides = 14;
const engineSides = 12;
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
    smooth: Map<Vector3, Vector3>;
}

type Triangles = Record<Surface, Part>;

function part(): Part
{
    return { positions: [], normals: [], smooth: new Map() };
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
        const angle = (i + 0.5) / sides * 2 * Math.PI;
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
function loft(out: Part, stations: Station[], exponent: number, sides: number, x = 0, y = 0): void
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
        for (let i = 0; i < sides; i++) {quad(out, at(near, i), at(near, i + 1), at(far, i + 1), at(far, i), inside);}
    }
    out.smooth.clear();
    for (const end of [0, rings.length - 1])
    {
        const [ring, centre] = [at(rings, end), at(centres, end)];
        const inside = centre.clone().setZ(centre.z + (end === 0 ? 1 : -1));
        for (let i = 0; i < sides; i++) {triangle(out, centre, at(ring, i), at(ring, i + 1), inside);}
    }
}

// A wing or fin with a diamond section, thickest 40% back along the chord. The side is 1 or -1.
function panel(out: Part, p: Panel, side: number): void
{
    const radians = p.angle * Math.PI / 180;
    const along = new Vector3(Math.cos(radians) * side, Math.sin(radians), 0);
    const across = new Vector3(-Math.sin(radians) * side, Math.cos(radians), 0);
    const base = new Vector3(p.root[0] * side, p.root[1], p.root[2]);
    const chord = (start: Vector3, length: number, thickness: number): Vector3[] => [
        start.clone(),
        start.clone().add(new Vector3(0, 0, length * 0.4)).addScaledVector(across, thickness / 2),
        start.clone().add(new Vector3(0, 0, length)),
        start.clone().add(new Vector3(0, 0, length * 0.4)).addScaledVector(across, -thickness / 2),
    ];
    const root = chord(base, p.rootChord, p.thickness);
    const tip = chord(base.clone().addScaledVector(along, p.span).setZ(base.z + p.sweep), p.tipChord, p.thickness * 0.4);
    const inside = new Vector3();
    for (const corner of [...root, ...tip]) {inside.addScaledVector(corner, 1 / 8);}
    for (let i = 0; i < 4; i++) {quad(out, at(root, i), at(root, i + 1), at(tip, i + 1), at(tip, i), inside);}
    for (const end of [root, tip]) {quad(out, at(end, 0), at(end, 1), at(end, 2), at(end, 3), inside);}
}

// A nozzle bell round the exit, a dark throat inside it and, for a pod, a nacelle in front.
function engine(parts: Triangles, e: Engine, x: number): void
{
    const [, y, z] = e.at;
    const r = e.radius;
    if (e.pod > 0)
    {
        loft(parts.hull, [
            { z: z - e.pod, width: r * 0.35, height: r * 0.35 },
            { z: z - e.pod * 0.75, width: r * 1.05, height: r * 1.05 },
            { z: z - 0.5, width: r * 1.1, height: r * 1.1 },
        ], 2, engineSides, x, y);
    }
    const ring = (radius: number, at: number): Vector3[] => section({ z: at, width: radius, height: radius }, 2, engineSides, x, y);
    const [front, lip] = [ring(r * 1.1, z - 0.6), ring(r, z)];
    const [mouth, back] = [ring(r * 0.85, z), ring(r * 0.6, z - 0.5)];
    const axis = new Vector3(x, y, z - 0.3);
    const behind = new Vector3(x, y, z - 1);
    const floor = new Vector3(x, y, z - 0.5);
    for (let i = 0; i < engineSides; i++)
    {
        const j = i + 1;
        quad(parts.metal, at(front, i), at(front, j), at(lip, j), at(lip, i), axis);
        quad(parts.metal, at(lip, i), at(lip, j), at(mouth, j), at(mouth, i), behind);
        quad(parts.dark, at(mouth, i), at(mouth, j), at(back, j), at(back, i), axis, true);
        triangle(parts.dark, floor, at(back, i), at(back, j), behind, true);
    }
}

function geometry({ positions, normals }: Part): BufferGeometry
{
    const result = new BufferGeometry();
    result.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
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
function glareMaterial(role: Role): SpriteNodeMaterial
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

/** A new ship model of a design, centred on its own origin, nose along -z. */
export function makeShipModel(name: ShipDesignName): ShipModel
{
    const design = designs[name];
    const parts: Triangles = { hull: part(), trim: part(), metal: part(), canopy: part(), dark: part() };
    loft(parts.hull, design.hull.stations, design.hull.exponent, hullSides);
    loft(parts.canopy, design.canopy, 2, hullSides);
    for (const p of design.panels)
    {
        panel(parts[p.surface], p, 1);
        if (p.pair) {panel(parts[p.surface], p, -1);}
    }
    const exits: Engine[] = design.engines.flatMap(e => (e.pair ? [e, { ...e, at: [-e.at[0], e.at[1], e.at[2]] as const }] : [e]));
    for (const e of exits) {engine(parts, e, e.at[0]);}

    const materials: Record<Surface, MeshStandardNodeMaterial> = {
        hull: shipFinish(design.palette.hull, 0.34, 0.42),
        trim: shipFinish(design.palette.trim, 0.28, 0.32),
        metal: shipFinish("shipMetal", 0.24, 0.84),
        canopy: shipFinish("shipCanopy", 0.1, 0.65),
        dark: new MeshStandardNodeMaterial({ color: color("shipDark"), roughness: 0.9 }),
    };
    // Everything hangs in one group scaled by the design, so screen-size floors divide by it.
    const object = new Group();
    object.scale.setScalar(design.scale);
    for (const surface of Object.keys(parts) as Surface[])
    {
        if (parts[surface].positions.length > 0) {object.add(new Mesh(geometry(parts[surface]), materials[surface]));}
    }

    const glow = new Color(color(design.palette.glow));
    const trailMaterial = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, fog: false });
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
        sprite.position.copy(trail.position);
        trails.push(trail);
        glares.push({ sprite, size: e.radius * glareSize });
        object.add(trail, sprite);
    }

    const light = (role: Role, at: Point): Sprite =>
    {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- three's node materials are typed apart from their classes.
        const sprite = new Sprite(glareMaterial(role));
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
        exhaust.color.copy(glow).multiplyScalar(power);
        for (const trail of trails) {trail.scale.z = design.trail * (0.08 + 0.92 * thrust);}
        const angle = distance / design.scale;
        for (const { sprite, size } of glares) {sprite.scale.setScalar(Math.max(size * (0.7 + 0.6 * thrust), angle * glareAngle * power));}
        const lightSize = Math.max(0.35, angle * lightAngle);
        for (const sprite of lights) {sprite.scale.setScalar(lightSize);}
        strobe.scale.setScalar(lightSize * 1.6);
        strobe.visible = strobeLit(design.strobe, time);
    };
    update(0, 0, 0);
    return { object, update };
}

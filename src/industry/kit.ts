import type { Role } from "../palette.ts";
import { color } from "../palette.ts";
import type { Layout } from "../settlements/layout.ts";
import type { Compound } from "./compound.ts";
import { clearOfRoads } from "./compound.ts";

// The kit of shapes works are built from: boxes, roofs, round vessels, pipes, beams and lattices,
// each painted with a palette colour and a finish that src/industry/look.ts draws. A `Kit` is a
// place to build at, with axes of its own: the first two lie on the ground and the third points
// up, all in metres. Everything lands on one `Sheet`, which becomes one mesh. A sheet is either
// near, with everything on it, or far, with fewer sides and without the small parts; both come from
// the same random numbers, so a builder must draw the same ones for both. No three.js.

/** A place in a kit's own axes. */
export type Spot = readonly [number, number, number];

/** The finishes in the order the shader numbers them. */
export const finishes = ["paint", "cladding", "concrete", "windows", "ribbon", "hazard", "glow", "ore", "pool", "flame"] as const;
/** How a surface is made. */
export type Finish = typeof finishes[number];

/** A colour and a finish; `seed` tells one building's weathering and lit windows from another's. */
export interface Paint {
    role: Role;
    finish: Finish;
    seed?: number;
}

/** A light on a structure. */
export interface KitLamp {
    at: Spot;
    /** A red one that warns ships off, or one that lights the place. */
    kind: "warning" | "flood";
}

/** Steam or smoke that rises from a mouth. */
export interface KitPlume {
    at: Spot;
    kind: "steam" | "smoke";
    /** The mouth's radius and how far the plume can be seen to rise, in metres. */
    radius: number;
    rise: number;
}

/** Foundations go this far below the ground, in metres, as the ground seen from afar is coarser. */
export const footing = 1.5;
/** Numbers per vertex: place, normal, uv, colour, and finish with seed and height. */
const stride = 14;

/** What a vertex's seed is raised by where everyone has left. */
export const deadFrom = 4;

/** Whatever has been built, in the compound's axes. */
export class Sheet
{
    readonly far: boolean;
    /** Whether anything still runs. */
    readonly alive: boolean;
    readonly lamps: KitLamp[] = [];
    readonly plumes: KitPlume[] = [];
    readonly vertices: number[] = [];
    readonly indices: number[] = [];
    private readonly taken: { x: number; y: number; radius: number }[] = [];
    private readonly compound: Compound;
    private readonly roads: Layout["roads"];

    constructor(far: boolean, alive: boolean, compound: Compound, roads: Layout["roads"])
    {
        this.far = far;
        this.alive = alive;
        this.compound = compound;
        this.roads = roads;
    }

    get count(): number
    {
        return this.vertices.length / stride;
    }

    /** Whether no road runs through a circle of ground, which is then taken. */
    take(x: number, y: number, radius: number): boolean
    {
        const clear = clearOfRoads(this.compound, this.roads, [x, y], radius);
        if (clear) {this.taken.push({ x, y, radius });}
        return clear;
    }

    /** Whether nothing has taken any of a circle of ground yet. */
    free(x: number, y: number, radius: number): boolean
    {
        return this.taken.every(other => Math.hypot(other.x - x, other.y - y) > other.radius + radius);
    }
}

/** A sheet's vertices as separate lists. */
export function unpack({ vertices, count }: Sheet): { position: Float32Array; normal: Float32Array; uv: Float32Array; tint: Float32Array; look: Float32Array }
{
    const pick = (from: number, size: number): Float32Array =>
    {
        const list = new Float32Array(count * size);
        for (let n = 0; n < count; n++) {for (let c = 0; c < size; c++) {list[n * size + c] = vertices[n * stride + from + c] ?? 0;}}
        return list;
    };
    return { position: pick(0, 3), normal: pick(3, 3), uv: pick(6, 2), tint: pick(8, 3), look: pick(11, 3) };
}

const linear = new Map<Role, Spot>();

/** A role's colour as linear light. */
export function light(role: Role): Spot
{
    let known = linear.get(role);
    if (!known)
    {
        const hex = color(role);
        const part = (shift: number): number =>
        {
            const c = (hex >> shift & 255) / 255;
            return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        };
        linear.set(role, known = [part(16), part(8), part(0)]);
    }
    return known;
}

function minus(a: Spot, b: Spot): Spot
{
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Spot, b: Spot): number
{
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Spot, b: Spot): Spot
{
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function unit(a: Spot): Spot
{
    const length = Math.hypot(...a) || 1;
    return [a[0] / length, a[1] / length, a[2] / length];
}

function plus(a: Spot, b: Spot, share = 1): Spot
{
    return [a[0] + b[0] * share, a[1] + b[1] * share, a[2] + b[2] * share];
}

/** A place to build at. */
export class Kit
{
    /** Whether small parts are left out. */
    readonly far: boolean;
    /** Whether anything still runs: no lamps, plumes or flames where not. */
    readonly alive: boolean;
    private readonly sheet: Sheet;
    private readonly middle: Spot;
    private readonly turn: readonly [cos: number, sin: number];

    constructor(sheet: Sheet, middle: Spot = [0, 0, 0], turn: readonly [number, number] = [1, 0])
    {
        this.far = sheet.far;
        this.alive = sheet.alive;
        this.sheet = sheet;
        this.middle = middle;
        this.turn = turn;
    }

    /** A kit with its origin at a place of this one, turned by an angle in radians. */
    at(x: number, y: number, z = 0, angle = 0): Kit
    {
        const [c, s] = this.turn;
        const [a, b] = [Math.cos(angle), Math.sin(angle)];
        return new Kit(this.sheet, this.place([x, y, z]), [c * a - s * b, s * a + c * b]);
    }

    /** Builds something that needs a circle of ground, if no road runs there. */
    stand(x: number, y: number, radius: number, build: (kit: Kit) => void, angle = 0): void
    {
        const [px, py] = this.place([x, y, 0]);
        if (this.sheet.take(px, py, radius)) {build(this.at(x, y, 0, angle));}
    }

    /** Whether nothing stands on a circle of ground yet. */
    free(x: number, y: number, radius: number): boolean
    {
        const [px, py] = this.place([x, y, 0]);
        return this.sheet.free(px, py, radius);
    }

    lamp(at: Spot, kind: KitLamp["kind"]): void
    {
        if (this.alive) {this.sheet.lamps.push({ at: this.place(at), kind });}
    }

    plume(at: Spot, kind: KitPlume["kind"], radius: number, rise: number): void
    {
        if (this.alive) {this.sheet.plumes.push({ at: this.place(at), kind, radius, rise });}
    }

    /** A flat face, its corners in order against the clock as seen from its lit side. */
    face(corners: readonly Spot[], paint: Paint): void
    {
        const [a, b, c] = corners;
        if (!a || !b || !c) {return;}
        const normal = unit(cross(minus(b, a), minus(c, a)));
        const flat = Math.abs(normal[2]) > 0.7;
        const along = unit([-normal[1], normal[0], 0]);
        const first = this.sheet.count;
        for (const at of corners)
        {
            const [u, v] = flat ? [at[0], at[1]] : [dot(minus(at, a), along), at[2]];
            this.vertex(at, normal, u, v, paint);
        }
        for (let n = 2; n < corners.length; n++) {this.sheet.indices.push(first, first + n - 1, first + n);}
    }

    /** A box standing on a rectangle, without a floor; walls that start at the ground get a footing. */
    box(x: number, y: number, [w, d]: readonly [number, number], z: number, height: number, paint: Paint, roof: Paint = paint): void
    {
        this.prism([[x - w / 2, y - d / 2], [x + w / 2, y - d / 2], [x + w / 2, y + d / 2], [x - w / 2, y + d / 2]], z, height, paint, roof);
    }

    /** Walls round an outline, given against the clock, and a flat roof. */
    prism(outline: readonly (readonly [number, number])[], z: number, height: number, paint: Paint, roof: Paint = paint): void
    {
        const foot = z === 0 && this.middle[2] === 0 ? -footing : z;
        outline.forEach(([ax, ay], n) =>
        {
            const [bx, by] = outline[(n + 1) % outline.length] ?? [ax, ay];
            this.face([[ax, ay, foot], [bx, by, foot], [bx, by, z + height], [ax, ay, z + height]], paint);
        });
        this.face(outline.map(([x, y]): Spot => [x, y, z + height]), roof);
        if (foot > 0.5) {this.face(outline.map(([x, y]): Spot => [x, y, foot]).reverse(), roof);}
    }

    /** A hall along the first axis whose cross-section, from the front wall's foot over the roof to the back wall's, is given in metres across and up. */
    hall(x: number, y: number, length: number, section: readonly (readonly [number, number])[], wall: Paint, roof: Paint): void
    {
        const [x0, x1] = [x - length / 2, x + length / 2];
        const dug = section.map(([a, z]) => [a, z === 0 ? -footing : z] as const);
        for (let n = 1; n < dug.length; n++)
        {
            const [[a, za], [b, zb]] = [dug[n - 1] ?? [0, 0], dug[n] ?? [0, 0]];
            this.face([[x0, y + b, zb], [x0, y + a, za], [x1, y + a, za], [x1, y + b, zb]], Math.abs(b - a) < 0.3 * Math.abs(zb - za) ? wall : roof);
        }
        this.face(dug.map(([a, z]): Spot => [x0, y + a, z]), wall);
        this.face(dug.map(([a, z]): Spot => [x1, y + a, z]).reverse(), wall);
    }

    /** A round body about the upright through the origin, from its profile's radii and heights, bottom to top; `soft` ones are round that way too. */
    round(profile: readonly (readonly [radius: number, height: number])[], sides: number, paint: Paint, soft = false): void
    {
        const around = this.sides(sides);
        const widest = Math.max(...profile.map(([r]) => r));
        const slopes = profile.slice(1).map(([r, z], n) =>
        {
            const [r0, z0] = profile[n] ?? [r, z];
            const length = Math.hypot(r - r0, z - z0) || 1;
            return [(z - z0) / length, (r0 - r) / length] as const;
        });
        const at = (n: number, end: number): readonly [number, number] =>
        {
            const own = slopes[n] ?? [1, 0];
            if (!soft) {return own;}
            const other = slopes[n + (end === 0 ? -1 : 1)] ?? own;
            const [a, b] = [own[0] + other[0], own[1] + other[1]];
            const length = Math.hypot(a, b) || 1;
            return [a / length, b / length];
        };
        slopes.forEach((_, n) =>
        {
            const first = this.sheet.count;
            for (const end of [0, 1])
            {
                const [r, z] = profile[n + end] ?? [0, 0];
                const [out, up] = at(n, end);
                for (let k = 0; k <= around; k++)
                {
                    const angle = 2 * Math.PI * k / around;
                    const [c, s] = [Math.cos(angle), Math.sin(angle)];
                    this.vertex([r * c, r * s, z === 0 && this.middle[2] === 0 ? -footing : z], [out * c, out * s, up], angle * widest, z, paint);
                }
            }
            for (let k = 0; k < around; k++)
            {
                const [a, b] = [first + k, first + k + around + 1];
                this.sheet.indices.push(a, a + 1, b + 1, a, b + 1, b);
            }
        });
    }

    /** A pipe through some places. */
    pipe(line: readonly Spot[], radius: number, paint: Paint, sides = 8): void
    {
        const around = this.far ? 4 : sides;
        const ways = line.slice(1).map((b, n) => unit(minus(b, line[n] ?? b)));
        ways.forEach((way, n) =>
        {
            const side = unit(Math.abs(way[2]) > 0.9 ? cross(way, [1, 0, 0]) : cross(way, [0, 0, 1]));
            const other = cross(way, side);
            const first = this.sheet.count;
            for (const end of [0, 1])
            {
                const joint = line[n + end] ?? [0, 0, 0];
                // Where two stretches meet both are cut along the plane between them.
                const cut = unit(plus(way, ways[n + (end === 0 ? -1 : 1)] ?? way));
                for (let k = 0; k <= around; k++)
                {
                    const angle = 2 * Math.PI * k / around;
                    const normal = plus([side[0] * Math.cos(angle), side[1] * Math.cos(angle), side[2] * Math.cos(angle)], other, Math.sin(angle));
                    const off: Spot = [normal[0] * radius, normal[1] * radius, normal[2] * radius];
                    this.vertex(plus(plus(joint, off), way, -dot(off, cut) / Math.max(0.3, dot(way, cut))), normal, angle * radius, joint[2], paint);
                }
            }
            for (let k = 0; k < around; k++)
            {
                const [a, b] = [first + k, first + k + around + 1];
                this.sheet.indices.push(a, a + 1, b + 1, a, b + 1, b);
            }
        });
    }

    /** A square beam from place to place. */
    beam(from: Spot, to: Spot, width: number, paint: Paint): void
    {
        const way = unit(minus(to, from));
        const side = unit(Math.abs(way[2]) > 0.95 ? [1, 0, 0] : cross(way, [0, 0, 1]));
        const other = cross(way, side);
        const h = width / 2;
        const corner = (at: Spot, n: number): Spot => plus(plus(at, side, [h, h, -h, -h][n & 3]), other, [-h, h, h, -h][n & 3]);
        for (let n = 0; n < 4; n++) {this.face([corner(from, n), corner(from, n + 1), corner(to, n + 1), corner(to, n)], paint);}
        if (width > 1) {this.face([0, 1, 2, 3].map(n => corner(to, n)), paint);}
    }

    /** An upright lattice mast about the origin, tapering from one width to another. */
    mast(z: number, height: number, [below, above]: readonly [number, number], bays: number, member: number, paint: Paint): void
    {
        const count = this.far ? Math.max(2, Math.ceil(bays / 2)) : bays;
        const corner = (n: number, level: number): Spot =>
        {
            const share = level / count;
            const h = (below + (above - below) * share) / 2;
            return [[h, h, -h, -h][n & 3] ?? 0, [-h, h, h, -h][n & 3] ?? 0, z + height * share];
        };
        for (let n = 0; n < 4; n++)
        {
            const foot = corner(n, 0);
            this.beam(z === 0 ? [foot[0], foot[1], -footing] : foot, corner(n, count), member, paint);
            for (let level = 0; level < count; level++)
            {
                this.beam(corner(n, level + 1), corner(n + 1, level + 1), member * 0.6, paint);
                this.beam(corner(n + level % 2, level), corner(n + 1 - level % 2, level + 1), member * 0.6, paint);
            }
        }
    }

    /** A lattice girder between two places, `depth` high and as wide. */
    girder(from: Spot, to: Spot, depth: number, bays: number, member: number, paint: Paint): void
    {
        const count = this.far ? Math.max(1, Math.ceil(bays / 2)) : bays;
        const way = minus(to, from);
        const side = unit(cross(way, [0, 0, 1]));
        const spot = (share: number, across: number, up: number): Spot => plus(plus(plus(from, way, share), side, across * depth / 2), [0, 0, 1], up * depth);
        for (const across of [-1, 1])
        {
            for (const up of [0, 1]) {this.beam(spot(0, across, up), spot(1, across, up), member, paint);}
            for (let n = 0; n < count; n++) {this.beam(spot(n / count, across, n % 2), spot((n + 1) / count, across, (n + 1) % 2), member * 0.6, paint);}
        }
        for (let n = 0; n <= count; n++) {this.beam(spot(n / count, -1, 1), spot(n / count, 1, 1), member * 0.6, paint);}
    }

    private sides(sides: number): number
    {
        return this.far ? Math.max(6, Math.round(sides / 2)) : sides;
    }

    private place([x, y, z]: Spot): Spot
    {
        const [c, s] = this.turn;
        return [this.middle[0] + x * c - y * s, this.middle[1] + x * s + y * c, this.middle[2] + z];
    }

    private vertex(at: Spot, [nx, ny, nz]: Spot, u: number, v: number, { role, finish, seed = 0 }: Paint): void
    {
        const [c, s] = this.turn;
        const [x, y, z] = this.place(at);
        this.sheet.vertices.push(x, y, z, nx * c - ny * s, nx * s + ny * c, nz, u, v, ...light(role), finishes.indexOf(finish), seed + (this.alive ? 0 : deadFrom), z);
    }
}

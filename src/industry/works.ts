import type { Role } from "../palette.ts";
import type { Layout } from "../settlements/layout.ts";
import { siteFrame } from "../settlements/layout.ts";
import type { Site, WorksKind } from "../settlements/sites.ts";
import { hashCell, isWorks } from "../settlements/sites.ts";
import { random } from "../terrain.ts";
import type { Cell, Compound } from "./compound.ts";
import type { Spot } from "./kit.ts";
import { Kit, Sheet, unpack } from "./kit.ts";
import type { Style } from "./parts.ts";
import { concrete, lightMast, office, pipeRack, steel, tank } from "./parts.ts";
import { litter, units } from "./units.ts";

// Builds one works site: its units in their cells, and what ties them together: a rack of pipes
// along the main road, the fence with its gate, the masts that light the streets, and what a
// landing pad needs. The same site on every machine and visit. No three.js, so it runs in the
// worker and in Node.

/** A light, relative to the site's middle along the planet's axes, in metres. */
export interface WorksLamp {
    at: Spot;
    kind: "warning" | "flood";
}

/** A plume, relative to the site's middle along the planet's axes; the lengths are in metres. */
export interface WorksPlume {
    at: Spot;
    kind: "steam" | "smoke";
    radius: number;
    rise: number;
}

/** One site's mesh, relative to its middle along the planet's axes. */
export interface WorksMesh {
    position: Float32Array;
    normal: Float32Array;
    uv: Float32Array;
    /** Linear light. */
    tint: Float32Array;
    /** The finish, the seed and the height above the ground, by vertex. */
    look: Float32Array;
    indices: Uint32Array;
    lamps: WorksLamp[];
    plumes: WorksPlume[];
}

const styles: Record<WorksKind, readonly Style[]> = {
    plant: [
        { wall: "worksWhite", accent: "worksBlue", roof: "worksRoof", steel: "worksSteel", ore: "worksSlag" },
        { wall: "worksSteel", accent: "worksRed", roof: "worksRoof", steel: "worksSteel", ore: "worksSlag" },
        { wall: "worksSand", accent: "worksGreen", roof: "worksRoof", steel: "worksSteel", ore: "worksSand" },
        { wall: "worksWhite", accent: "worksYellow", roof: "worksSteel", steel: "worksSteel", ore: "worksSlag" },
    ],
    mine: [
        { wall: "worksSand", accent: "worksYellow", roof: "worksRust", steel: "worksSteel", ore: "worksOre" },
        { wall: "worksSteel", accent: "worksWhite", roof: "worksRoof", steel: "worksSteel", ore: "worksOre" },
        { wall: "worksWhite", accent: "worksBlue", roof: "worksRoof", steel: "worksSteel", ore: "worksOre" },
    ],
    geothermal: [
        { wall: "worksWhite", accent: "worksGreen", roof: "worksRoof", steel: "worksSteel", ore: "worksSlag" },
        { wall: "worksSteel", accent: "worksBlue", roof: "worksWhite", steel: "worksSteel", ore: "worksSlag" },
    ],
};

/** The pipes on the rack along the main road, the widest first. */
const pipes: readonly Role[] = ["worksWhite", "worksSteel", "worksWhite", "worksRust", "worksYellow", "worksSteel"];
/** Metres between the main road's middle and the rack's, and how high it goes, over the lorries. */
const rack = { away: 12.5, height: 8.5, width: 5 } as const;
/** Metres between the fence's posts and between the masts along the streets. */
const [postEvery, mastEvery] = [8, 62];
/** How far the gate's opening reaches each side of the road's middle, in metres. */
const gate = 9;

/** Builds a site's works; `far` leaves out what can't be seen from some kilometres away. */
export function buildWorks(site: Site, layout: Layout, far: boolean): WorksMesh
{
    const { compound, roads } = layout;
    if (!compound || !isWorks(site.kind)) {throw new Error(`Nothing to build on a ${site.kind}.`);}
    const sheet = new Sheet(far, site.state !== "abandoned", compound, roads);
    const kit = new Kit(sheet);
    const choices = styles[site.kind];
    const style = choices[(site.society + site.id) % choices.length] ?? choices[0];
    if (!style) {throw new Error("Works need a style.");}
    compound.cells.forEach(({ unit, middle: [x, y], size }, n) =>
    {
        const next = random(hashCell(site.id % 2 ** 31, 7, n)[0]);
        const own = kit.at(x, y, 0, y > 0 ? 0 : Math.PI);
        if (unit === "pad") {besidePad(own, size, style, next);}
        else
        {
            units[unit](own, size, next, style);
            litter(own, size, next);
        }
    });
    tie(kit, compound, style, site.kind);

    const { position, normal, uv, tint, look } = unpack(sheet);
    const { middle: up, east, north } = siteFrame(site);
    const [c, s] = [Math.cos(compound.turn), Math.sin(compound.turn)];
    const out = (x: number, y: number, z: number): [number, number, number] =>
    {
        const [a, b] = [x * c - y * s, x * s + y * c];
        const along = (axis: 0 | 1 | 2): number => a * east[axis] + b * north[axis] + z * up[axis];
        return [along(0), along(1), along(2)];
    };
    // The site's middle is on the ground, which curves away from the plane.
    const radius = Math.hypot(site.centre.x, site.centre.y, site.centre.z);
    const drop = (x: number, y: number): number => (x * x + y * y) / 2 / radius;
    const moved = ([x, y, z]: Spot): Spot => out(x, y, z - drop(x, y));
    for (let n = 0; n < position.length; n += 3)
    {
        const [x = 0, y = 0, z = 0] = position.subarray(n, n + 3);
        position.set(moved([x, y, z]), n);
        const [nx = 0, ny = 0, nz = 0] = normal.subarray(n, n + 3);
        normal.set(out(nx, ny, nz), n);
    }
    return {
        position, normal, uv, tint, look,
        indices: Uint32Array.from(sheet.indices),
        lamps: sheet.lamps.map(({ at, kind }) => ({ at: moved(at), kind })),
        plumes: sheet.plumes.map(({ at, ...rest }) => ({ at: moved(at), ...rest })),
    };
}

// The pad's cell: its tower and its fuel in the corner furthest from where ships come in, low enough to fly over.
function besidePad(kit: Kit, [w, d]: Cell["size"], style: Style, next: () => number): void
{
    const seed = next();
    for (const side of [-1, 1]) {kit.stand(side * (w / 2 - 9), -d / 2 + 10, 8, at => {tank(at, 4.6, 7, "worksWhite", style, seed + side / 4);});}
    kit.stand(0, -d / 2 + 9, 12, at =>
    {
        office(at, [22, 11, 6.8], style, seed);
        at.at(7, 2).round([[2, 7.6], [1.8, 13], [3.6, 14], [4, 17]], 12, { role: "worksWhite", finish: "paint" });
        at.at(7, 2).round([[3.75, 14.3], [4.12, 16.6]], 12, { role: "worksGlass", finish: "ribbon", seed });
        at.at(7, 2).round([[4.4, 17], [4.4, 17.5], [0, 18]], 12, { role: style.roof, finish: "paint" });
        at.lamp([7, 2, 18.6], "warning");
    });
}

function tie(kit: Kit, { half: [hx, hy], cells }: Compound, style: Style, kind: WorksKind): void
{
    // The rack runs from the innermost cell to the pad's, on the side away from the pad.
    const pad = cells.find(({ unit }) => unit === "pad");
    const side = (pad?.middle[1] ?? 0) > 0 ? -1 : 1;
    if (kind !== "mine")
    {
        const count = Math.ceil(2 * (hx - 12) / 60);
        const length = 2 * (hx - 12) / count;
        for (let n = 0; n < count; n++) {kit.stand((n + 0.5) * length - hx + 12, side * rack.away, 3, at => {pipeRack(at, length, rack.height, rack.width, style, pipes);});}
    }

    for (const y of [-hy + 4.4, hy - 4.4, side * -10])
    {
        const count = Math.floor(2 * (hx - 14) / mastEvery);
        for (let n = 0; n <= count; n++) {kit.stand((n / count - 0.5) * 2 * (hx - 14), y, 1, at => {lightMast(at, 12, style);});}
    }

    const post: { role: Role; finish: "paint" } = { role: "worksSteel", finish: "paint" };
    const run = (from: readonly [number, number], to: readonly [number, number]): void =>
    {
        const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
        const count = Math.round(length / postEvery);
        const at = (n: number): readonly [number, number] => [from[0] + (to[0] - from[0]) * n / count, from[1] + (to[1] - from[1]) * n / count];
        for (let n = 0; n < count; n++)
        {
            const [[ax, ay], [bx, by]] = [at(n), at(n + 1)];
            kit.stand((ax + bx) / 2, (ay + by) / 2, postEvery / 2, () =>
            {
                kit.beam([ax, ay, -1], [ax, ay, 2.7], 0.16, post);
                for (const z of [0.5, 1.5, 2.5]) {kit.beam([ax, ay, z], [bx, by, z], 0.07, post);}
            });
        }
    };
    if (!kit.far)
    {
        run([hx, -hy], [-hx, -hy]);
        run([-hx, hy], [hx, hy]);
        run([-hx, -hy], [-hx, hy]);
        run([hx, -hy], [hx, -gate]);
        run([hx, gate], [hx, hy]);
    }
    kit.stand(hx - 4, side * -14, 5, at =>
    {
        at.box(0, 0, [6, 5], 0, 3.4, { role: "worksWhite", finish: "ribbon", seed: 0.3 }, concrete);
        at.box(0, 0, [8, 7], 3.4, 0.5, { role: style.accent, finish: "paint" });
    });
    for (const y of [-gate, gate])
    {
        kit.stand(hx, y, 1.5, at =>
        {
            at.box(0, 0, [1.6, 1.6], 0, 7.4, { role: style.accent, finish: "hazard" });
            at.lamp([0, 0, 8], "flood");
        });
    }
    kit.beam([hx, -gate, 7], [hx, gate, 7], 0.9, steel(style));
}

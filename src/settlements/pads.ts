import type { Earthwork, Groundwork } from "../groundwork.ts";
import { shownBy } from "../groundwork.ts";
import type { Terrain } from "../terrain.ts";
import { faceDirection, heightAt, patchSize, smoothRise, smoothstep, surfaceAt } from "../terrain.ts";
import type { WorldVec } from "../world.ts";
import type { Direction } from "./habitability.ts";
import { tangents } from "./habitability.ts";
import type { Layout, Point, SiteFrame } from "./layout.ts";
import { onPlanet, siteFrame } from "./layout.ts";
import type { Site, SiteMap } from "./sites.ts";
import { angleBetween, siteCells, unit } from "./sites.ts";

// The settlements' landing pads as places on the planet: each one's level ground, as an earthwork,
// where its lights stand and whether a ship is on it. Where a pad lies in its site is up to
// src/settlements/layout.ts. A pad takes laying out its whole site, up to a fifth of a second for a
// city, so whoever knows it already can hand it over. Pure, so it runs in the workers, on the main
// thread and in Node.

/** A landing pad's level ground. */
export interface PadGround {
    /** The id of its site, which has just this one. */
    site: number;
    /** The unit direction of its middle from the planet's centre. */
    at: Direction;
    /** Its height above the planet's radius, in metres. */
    height: number;
    radius: number;
    /** The width of the bank round it, in metres. */
    bank: number;
}

/** The pads' level ground, and a way to share it. */
export interface PadWorks extends Groundwork {
    /** A site's pad. */
    padOf: (site: Site) => PadGround;
    /** Takes over pads worked out elsewhere from the same planet. */
    learn: (pads: readonly PadGround[]) => void;
}

/** One light at a pad. */
export interface PadLight {
    /** Where it stands on the ground, relative to the planet's centre, in metres. */
    position: WorldVec;
    /** Its place in the row that leads in, 0 at the far end to 1 at the pad; null for those round the pad. */
    along: number | null;
}

/** Level ground beyond a pad's edge, in metres. */
const apron = 4;
/** A bank's least and greatest width, and how much wider it gets per metre cut or filled, in metres. */
const bankWidth = { least: 9, most: 45, perMetre: 3 } as const;
/** A pad stands at least this far above water beside it, in metres. */
const dry = 1.5;
/** No pad lies further from its site's middle than this, in the site's radii. */
export const padWithin = 1.5;
/** The largest pad's radius, in metres. */
const largest = 40;
/** Pads kept worked out. */
const padsKept = 1024;
/** Metres between the lights round a pad. */
const ringApart = 10;
/** The row of lights that leads in: how far from the pad's edge it starts, the metres between its lights, its length in the pad's radii, and the bar across it: how far along, and its lights to each side. */
const row = { from: 18, apart: 20, length: 9, bar: 0.5, wings: 2, wingsApart: 7 } as const;

const nothing: readonly Earthwork[] = [];

function layPad(prepared: Terrain, site: Site, { middle, radius }: Layout["pad"]): PadGround
{
    const frame = siteFrame(site);
    const place = ([x, y]: Point): Direction => onPlanet(frame, [middle[0] + x, middle[1] + y], prepared.radius);
    const spots = Array.from({ length: 9 }, (_, n) => surfaceAt(prepared, ...place(n === 0 ? [0, 0] : [radius * Math.cos(n * Math.PI / 4), radius * Math.sin(n * Math.PI / 4)]), prepared.finestSpacing));
    const mean = spots.reduce((sum, { height }) => sum + height, 0) / spots.length;
    const height = Math.max(mean, ...spots.map(spot => spot.depth > 0 ? spot.height + dry : -Infinity));
    const gap = Math.max(...spots.map(spot => Math.abs(spot.height - height)));
    return { site: site.id, at: place([0, 0]), height, radius, bank: Math.min(bankWidth.most, bankWidth.least + bankWidth.perMetre * gap) };
}

/** A pad's level ground as an earthwork on a planet of a radius. */
function levelPad(planet: number, { at, height, radius, bank }: PadGround): Earthwork
{
    const flat = radius + apron;
    const [east, north] = tangents(at);
    return {
        span: radius,
        at: (x, y, z, out) =>
        {
            const u = planet * (x * east[0] + y * east[1] + z * east[2]);
            const v = planet * (x * north[0] + y * north[1] + z * north[2]);
            const away = Math.hypot(u, v);
            if (away >= flat + bank) {return false;}
            out.share = 1 - smoothstep(flat, flat + bank, away);
            out.height = height;
            const fall = away > 0 ? -smoothRise(flat, flat + bank, away) / away : 0;
            for (const c of [0, 1, 2] as const)
            {
                out.shareSlope[c] = fall * (u * east[c] + v * north[c]);
                out.heightSlope[c] = 0;
            }
            return true;
        },
    };
}

/** The pads of all of a planet's settlements on its prepared ground, each worked out when its site is come near. */
export function padWorks(prepared: Terrain, map: SiteMap, layoutOf: (site: Site) => Layout): PadWorks
{
    const { radius } = prepared;
    const cellLevels = siteCells(prepared.kind).map(({ perFace }) => Math.log2(perFace));
    const known = new Map<number, { pad: PadGround; work: Earthwork }>();

    function keep(pad: PadGround): { pad: PadGround; work: Earthwork }
    {
        if (known.size >= padsKept) {known.clear();}
        const kept = { pad, work: levelPad(radius, pad) };
        known.set(pad.site, kept);
        return kept;
    }
    const find = (site: Site): { pad: PadGround; work: Earthwork } => known.get(site.id) ?? keep(layPad(prepared, site, layoutOf(site).pad));

    return {
        worksIn: ({ face, level, x, y }, spacing) =>
        {
            if (shownBy(largest, spacing) <= 0) {return nothing;}
            const [a = 0, b = 0, c = 0] = faceDirection(face, 2 * (x + 0.5) / 2 ** level - 1, 2 * (y + 0.5) / 2 ** level - 1, [0, 0, 0]);
            const middle: Direction = [a, b, c];
            // A circle round the square, which is at most a little wider than its nominal size.
            const around = patchSize(radius, level) * 0.85;
            return cellLevels.flatMap((cellLevel, tier) =>
            {
                if (level < cellLevel) {return [];}
                const site = map.siteInCell(tier, face, x >> (level - cellLevel), y >> (level - cellLevel));
                if (!site || angleBetween(middle, unit(site.centre)) * radius > around + padWithin * site.radius + bankWidth.most + largest) {return [];}
                const { pad, work } = find(site);
                return angleBetween(middle, pad.at) * radius < around + pad.radius + apron + pad.bank ? [work] : [];
            });
        },
        padOf: site => find(site).pad,
        learn: pads => { for (const pad of pads) {if (!known.has(pad.site)) {keep(pad);}} },
    };
}

/** The lights at a site's pad, standing on a planet's finished ground: a ring round it, and a row with a bar across it that leads in from where ships come. */
export function padLights(terrain: Terrain, site: Site, { middle, radius, heading }: Layout["pad"]): PadLight[]
{
    const frame: SiteFrame = siteFrame(site);
    const [c, s] = [Math.cos(heading), Math.sin(heading)];
    /** A light so far out along the way in, and so far to its side. */
    const light = (out: number, side: number, along: number | null): PadLight =>
    {
        const [x, y, z] = onPlanet(frame, [middle[0] + out * c - side * s, middle[1] + out * s + side * c], terrain.radius);
        const r = terrain.radius + heightAt(terrain, x, y, z, terrain.finestSpacing);
        return { position: { x: x * r, y: y * r, z: z * r }, along };
    };
    const count = Math.round(2 * Math.PI * radius / ringApart);
    const ring = Array.from({ length: count }, (_, n) => light(radius * Math.cos(2 * Math.PI * n / count), radius * Math.sin(2 * Math.PI * n / count), null));
    const steps = Math.round(row.length * radius / row.apart);
    const bar = Math.round(steps * row.bar);
    const line = Array.from({ length: steps }, (_, n) =>
    {
        const [out, along] = [radius + row.from + (steps - 1 - n) * row.apart, n / Math.max(1, steps - 1)];
        const sides = n === bar ? Array.from({ length: 2 * row.wings + 1 }, (__, k) => (k - row.wings) * row.wingsApart) : [0];
        return sides.map(side => light(out, side, along));
    }).flat();
    return [...ring, ...line];
}

/** How far along the ground a position relative to the planet's centre is from a pad's middle, in the pad's radii. */
export function padRadiiAway({ at, radius }: Pick<PadGround, "at" | "radius">, planet: number, position: WorldVec): number
{
    return angleBetween(at, unit(position)) * planet / radius;
}

/** Whether a position relative to the planet's centre is over a pad, at any height. */
export function overPad(pad: Pick<PadGround, "at" | "radius">, planet: number, position: WorldVec): boolean
{
    return padRadiiAway(pad, planet, position) <= 1;
}

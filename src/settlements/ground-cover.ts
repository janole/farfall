import { abs, attribute, clamp, cos, dot, float, floor, fract, If, int, ivec2, length, Loop, max, mix, mod, sin, smoothstep, textureLoad, uniform, uniformArray, varying, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { Color, DataTexture, FloatType, NearestFilter, RGBAFormat, Vector3 } from "three/webgpu";

import { features } from "../features.ts";
import { referenceBody } from "../flight.ts";
import type { GroundCover, GroundPixel } from "../ground.ts";
import { patchPlace } from "../ground.ts";
import { eye } from "../origin.ts";
import type { Role } from "../palette.ts";
import { color } from "../palette.ts";
import type { Planet } from "../system.ts";
import { relative, surfaceDistance } from "../system.ts";
import type { ChartAnswer, ChartQuery } from "./chart-worker.ts";
import ChartWorker from "./chart-worker.ts?worker";
import { chartSizes, chartWidth, stripKinds, wornFrom } from "./ground-chart.ts";
import type { Direction } from "./habitability.ts";
import { tangents } from "./habitability.ts";
import { setPads } from "./landing-pads.ts";
import { nightLights, noise, tints } from "./night-lights.ts";
import { settlementsOf } from "./settled.ts";
import { unit } from "./sites.ts";

// What people have built on the ground, painted by the ground shader: roads, streets, blocks,
// fields and pads by day, their lamps by night. Workers draw charts of the shapes round the camera
// (src/settlements/ground-chart.ts); a pixel looks its cell up in the finest chart that covers it
// and isn't too fine for it, and works out its distance to the shapes there. The charts blend into
// each other by a pixel's size and towards their windows' edges. Places on a chart are worked out
// from the patch's own coordinates and an offset taken in 64 bits, so lines stay still and sharp.
//
// A chart is drawn afresh in the background once the camera has moved on; as every shape follows
// from the planet's seed, the new one shows the same roads.

type Bool = Node<"bool">;
type Float = Node<"float">;
type Vec2 = Node<"vec2">;
type Vec3 = Node<"vec3">;
type Vec4 = Node<"vec4">;

/** Per chart: asked for below this height in metres, drawn afresh once the camera has moved this far in window widths, and the pixel sizes in metres over which it gives way to the next. */
const uses = [
    { below: 30_000, move: 0.13, fade: [22, 42] },
    { below: 450_000, move: 0.13, fade: [180, 330] },
    { below: 6_000_000, move: 0.12, fade: [2000, 3000] },
] as const;
/** Where a chart fades out towards its window's edge, as shares of the way there. */
const edgeFade = [0.88, 0.98] as const;
/** No road's verge or lamplight reaches further from its middle line than this and a pixel or two, in metres. */
const widest = 26;
/** How brightly a pad's ground is lit at night. */
const floodlight = 0.9;
/** Distance between the lamps along a road, in metres. */
const lampsApart = 42;

/** One chart as the shader reads it. */
interface Sheet {
    level: number;
    texture: DataTexture;
    /** The planet it lies on, or null before the first one. */
    planet: Planet | null;
    middle: Direction;
    axes: readonly [Direction, Direction, Direction];
    east: Vector3;
    north: Vector3;
    up: Vector3;
}

function makeSheet(level: number): Sheet
{
    const { rows } = chartSizes[level] ?? { rows: 1 };
    const texture = new DataTexture(new Float32Array(chartWidth * rows * 4), chartWidth, rows, RGBAFormat, FloatType);
    texture.minFilter = texture.magFilter = NearestFilter;
    texture.needsUpdate = true;
    const none: Direction = [0, 0, 0];
    return { level, texture, planet: null, middle: none, axes: [none, none, none], east: new Vector3(), north: new Vector3(), up: new Vector3() };
}

const sheets = features.settlements && features.roads ? chartSizes.map((_, level) => makeSheet(level)) : [];

/** A patch's place on a sheet: its origin along the sheet's axes, or far below it on another planet. */
function offsetOn(sheet: Sheet): Node<"vec3">
{
    const offset = new Vector3();
    return uniform(offset).onObjectUpdate(({ object }) =>
    {
        const { planet, place } = patchPlace(object);
        if (!planet || !place || planet !== sheet.planet) {return offset.set(0, 0, -1e12);}
        const along = ([x, y, z]: Direction): number => planet.radius * (place.x * x + place.y * y + place.z * z);
        return offset.set(along(sheet.axes[0]), along(sheet.axes[1]), along(sheet.axes[2]));
    });
}

function tone(role: Role): Vec3
{
    const { r, g, b } = new Color(color(role));
    return vec3(r, g, b);
}

/** What a chart shows at a pixel. */
interface Reading {
    /** How much of the pixel is road, how much its worn edge, and the colour of the road. */
    paved: Float;
    verge: Float;
    road: Vec3;
    /** The lamps' light with their tint. */
    lamps: Vec3;
}

/** How a chart is read at a pixel: where on it, the pixel's size, and whether lamps are lit. */
interface Look {
    at: Vec2;
    footprint: Float;
    dark: Float;
}

function texelAt(sheet: Sheet, index: Float): Vec4
{
    return textureLoad(sheet.texture, ivec2(int(mod(index, chartWidth)), int(floor(index.div(chartWidth)))));
}

// The head of the cell a place lies in: where its shapes start and how many strips, blocks and discs there are.
function headAt(sheet: Sheet, at: Vec2): Vec4
{
    const { cell, cells } = chartSizes[sheet.level] ?? { cell: 1, cells: 1 };
    const spot = clamp(floor(at.div(cell).add(cells / 2)), 0, cells - 1).toVar();
    return texelAt(sheet, spot.y.mul(cells).add(spot.x)).toVar();
}

function repeat(count: Float, body: (n: Float) => void): void
{
    Loop({ start: int(0), end: int(count), type: "int", condition: "<" }, ({ i }) => {body(float(i));});
}

// The roads and streets at a place: the one that covers most of the pixel gives the colour and the
// markings, the brightest lamp the light.
function readStrips(sheet: Sheet, head: Vec4, { at, footprint, dark }: Look): Reading
{
    const paved = float(0).toVar();
    const verge = float(0).toVar();
    const lamps = vec3(0).toVar();
    /** The best strip's kind with its wear, half width, and the pixel's distance to the side of its middle line and along the road. */
    const best = vec4(0).toVar();
    const brightest = float(0).toVar();
    const society = float(0).toVar();
    /** The strips the pixel lies on: the sum of their ways, at twice their angle so that there and back are the same, and how many. Where they don't run the same way it is a junction, without markings. */
    const ways = vec3(0).toVar();
    repeat(head.y, n =>
    {
        const start = head.x.add(n.mul(2)).toVar();
        const ends = texelAt(sheet, start).toVar();
        const line = ends.zw.sub(ends.xy).toVar();
        const from = at.sub(ends.xy).toVar();
        const span = length(line).max(0.01).toVar();
        const along = dot(from, line).div(span).toVar();
        const away = length(from.sub(line.mul(clamp(along.div(span), 0, 1)))).toVar();
        // Most of a cell's strips are nowhere near the pixel.
        If(away.lessThan(footprint.mul(1.5).add(widest)), () =>
        {
            const look = texelAt(sheet, start.add(1)).toVar();
            const half = look.x;
            // Narrower than a pixel, a road covers a part of it.
            const wide = max(half, footprint.mul(0.6)).toVar();
            const covers = clamp(wide.sub(away).div(footprint).add(0.5), 0, 1).mul(half.div(wide)).toVar();
            If(away.lessThan(half), () =>
            {
                const way = line.div(span);
                ways.addAssign(vec3(way.x.mul(way.x).sub(way.y.mul(way.y)), way.x.mul(way.y).mul(2), 1));
            });
            // Main roads run over the streets they cross.
            const rank = mod(look.y, wornFrom).toVar();
            If(covers.greaterThan(0).and(covers.mul(rank.add(4)).greaterThan(paved.mul(mod(best.x, wornFrom).add(4)))), () =>
            {
                // Square to the line, not round its end, or the markings would curl at every bend.
                best.assign(vec4(look.y, half, abs(line.x.mul(from.y).sub(line.y.mul(from.x))).div(span), along.add(look.z)));
            });
            paved.assign(max(paved, covers));
            verge.assign(max(verge, smoothstep(half.add(footprint).add(3.5), half, away).mul(half.div(wide))));
            const lit = fract(look.w).mul(dark).toVar();
            If(lit.greaterThan(0), () =>
            {
                const pool = max(footprint.mul(1.5), half.mul(2)).toVar();
                const beam = smoothstep(pool.mul(0.1), pool, away).oneMinus().mul(half.mul(2.4).div(pool)).toVar();
                const lamp = cos(along.add(look.z).mul(2 * Math.PI / lampsApart)).mul(0.5).add(0.5).pow(2).mul(1.9).add(0.25);
                const light = beam.mul(lit).mul(mix(lamp, float(1), smoothstep(6, 20, footprint))).toVar();
                If(light.greaterThan(brightest), () =>
                {
                    brightest.assign(light);
                    society.assign(floor(look.w));
                });
            });
        });
    });
    const kind = mod(best.x, wornFrom).toVar();
    const worn = best.x.greaterThanEqual(wornFrom).select(float(1), float(0)).toVar();
    const road = mix(tone("roadDirt"), tone("roadAsphalt"), smoothstep(stripKinds.lane, stripKinds.street, kind)).toVar();
    // Highways and main streets are marked: a broken middle line and a line along each edge.
    const close = smoothstep(0.9, 0.35, footprint).mul(worn.oneMinus()).mul(kind.greaterThan(1.5).and(ways.z.sub(length(ways.xy)).lessThan(0.12)).select(float(1), float(0))).toVar();
    If(close.greaterThan(0), () =>
    {
        const soft = footprint.mul(0.7).max(0.02);
        const lineAt = (from: Float): Float => smoothstep(soft.add(0.12), 0.1, abs(from));
        const dashes = smoothstep(0.02, 0.05, abs(fract(best.w.div(14)).sub(0.5)).sub(0.25));
        const marks = max(lineAt(best.z).mul(dashes), lineAt(best.z.sub(best.y).add(0.7)));
        road.assign(mix(road, tone("roadMark"), marks.mul(close).mul(0.8)));
    });
    // A lane is two tracks with grass between.
    const tracks = smoothstep(0.35, 0.9, abs(best.z.sub(1.2))).mul(0.5).mul(smoothstep(0.8, 0.3, footprint)).mul(kind.lessThan(0.5).select(float(1), float(0)));
    paved.mulAssign(worn.mul(0.45).add(tracks).oneMinus().max(0));
    const tint = uniformArray(tints.map(role => new Color(color(role))), "color").element(int(society)) as unknown as Vec3;
    // As the sites' own light: brighter from afar, where the eye is used to the dark, pale at its brightest.
    const strength = brightest.mul(smoothstep(20, 400, footprint).mul(7).add(smoothstep(5, 60, footprint).mul(0.6)).add(0.6)).mul(smoothstep(0, 1.2, footprint).mul(0.75).add(0.25)).toVar();
    lamps.assign(mix(tint, vec3(1), smoothstep(0.8, 2.6, strength).mul(0.5)).mul(strength));
    return { paved, verge, road, lamps };
}

function chance(p: Vec2): Float
{
    const q = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();
    q.addAssign(dot(q, q.yzx.add(33.33)));
    return fract(q.x.add(q.y).mul(q.z));
}

/** The colours of crops, and what a field's number picks from them. */
const crops: readonly Role[] = ["cropGreen", "cropGold", "cropPale", "cropSoil"];

/** The width of a slab of concrete on an industrial plot, in metres. */
const slab = 12;

// The blocks at a place, over the ground's own colour: paved centres, plots with a shade each,
// fields in rows, and the pad with its marks and, at night, the light on it.
function layBlocks(sheet: Sheet, head: Vec4, { at, footprint, dark }: Look, ground: Vec3, isEarth: boolean): { colour: Vec3; smooth: Float; flood: Float }
{
    const colour = ground.toVar();
    const smooth = float(0).toVar();
    const flood = float(0).toVar();
    const inner = float(-1e6).toVar();
    const sides = vec4(0).toVar();
    const look = vec4(0).toVar();
    const middle = vec2(0).toVar();
    const across = vec2(1, 0).toVar();
    const first = head.x.add(head.y.mul(2)).toVar();
    repeat(head.z, n =>
    {
        const start = first.add(n.mul(3)).toVar();
        const [one, two] = [texelAt(sheet, start).toVar(), texelAt(sheet, start.add(1)).toVar()];
        const [a, b, c, d] = [one.xy, one.zw, two.xy, two.zw];
        const inside = (from: Vec2, to: Vec2): Float =>
        {
            const line = to.sub(from).toVar();
            const off = at.sub(from);
            return line.x.mul(off.y).sub(line.y.mul(off.x)).div(length(line).max(0.01));
        };
        const away = vec4(inside(a, b), inside(b, c), inside(c, d), inside(d, a)).toVar();
        const depth = away.x.min(away.y).min(away.z).min(away.w).toVar();
        If(depth.greaterThan(inner), () =>
        {
            inner.assign(depth);
            sides.assign(away);
            look.assign(texelAt(sheet, start.add(2)));
            middle.assign(a.add(b).add(c).add(d).div(4));
            across.assign(b.sub(a).normalize());
        });
    });
    const covers = smoothstep(footprint.negate(), 0, inner).toVar();
    If(covers.greaterThan(0), () =>
    {
        const use = mod(look.x, wornFrom).toVar();
        const worn = look.x.greaterThanEqual(wornFrom).select(float(1), float(0)).toVar();
        const kept = worn.mul(0.6).oneMinus().toVar();
        const is = (which: number): Bool => abs(use.sub(which)).lessThan(0.5);
        const [u, v] = [sides.w.div(sides.w.add(sides.y)).toVar(), sides.x.div(sides.x.add(sides.z)).toVar()];
        If(is(3), () =>
        {
            // Fields: a crop each, in rows along the block, with a rough strip left between them.
            const pick = look.z.mul(crops.length).toVar();
            const crop = (uniformArray(crops.map(role => new Color(color(role))), "color").element(int(pick)) as unknown as Vec3).toVar();
            const rows = sin(dot(at, vec2(across.y.negate(), across.x)).mul(2 * Math.PI / 9)).mul(smoothstep(3.5, 1.2, footprint)).mul(0.09);
            const shade = fract(pick).sub(0.5).mul(0.25).add(rows).add(1);
            const share = smoothstep(1.5, footprint.add(4), inner).mul(isEarth ? 0.8 : 0.5).mul(kept);
            colour.assign(mix(ground, crop.mul(shade), share));
        }).ElseIf(is(4), () =>
        {
            const from = at.sub(middle).toVar();
            const out = length(from).toVar();
            const soft = footprint.mul(0.7).max(0.05).toVar();
            colour.assign(mix(ground, tone("townPaving"), kept.mul(0.7)));
            const disc = smoothstep(look.y.add(soft), look.y.sub(soft), out).toVar();
            colour.assign(mix(colour, tone("padSurface"), disc));
            const ring = smoothstep(soft.add(0.5), 0.45, abs(out.sub(look.y.mul(0.86))));
            // An H the way ships come in, as on any landing ground.
            const way = vec2(cos(look.z), sin(look.z)).toVar();
            const [p, q] = [abs(dot(from, vec2(way.y.negate(), way.x))).toVar(), abs(dot(from, way)).toVar()];
            const size = look.y.mul(0.32).toVar();
            const bars = smoothstep(soft.add(0.8), 0.75, abs(p.sub(size.mul(0.62)))).mul(smoothstep(size.add(soft), size.sub(soft), q));
            const bar = smoothstep(soft.add(0.8), 0.75, q).mul(smoothstep(size.mul(0.62).add(soft), size.mul(0.62).sub(soft), p));
            colour.assign(mix(colour, tone("padMark"), max(ring, max(bars, bar)).mul(kept)));
            smooth.assign(0.9);
            // Lit from its edge, where the lamps stand.
            if (features.landingPads) {flood.assign(disc.mul(smoothstep(0, look.y, out).mul(0.7).add(0.3)).mul(worn.oneMinus()).mul(dark));}
        }).Else(() =>
        {
            // Two rows of plots, each with a shade of its own and a line round it.
            const plot = u.mul(look.y).toVar();
            const own = chance(vec2(floor(plot).add(look.z.mul(97)), floor(v.mul(2)).add(look.z.mul(31)))).toVar();
            const base = is(0).select(tone("townPaving"), is(2).select(tone("townWorks"), tone("townYard")));
            const share = is(0).select(float(0.8), is(2).select(float(0.75), own.mul(0.45).add(0.35)));
            const wall = abs(fract(plot).sub(0.5)).oneMinus().sub(0.5).mul(sides.w.add(sides.y)).div(look.y.max(1)).min(abs(v.sub(0.5)).mul(sides.x.add(sides.z)));
            const fence = smoothstep(footprint.add(0.35), 0.2, wall).mul(smoothstep(1.6, 0.5, footprint)).mul(0.35);
            colour.assign(mix(ground, base.mul(own.sub(0.5).mul(0.4).add(1)).mul(fence.oneMinus()), share.mul(kept)));
            smooth.assign(kept.mul(0.6));
            If(is(2), () =>
            {
                // Works stand on concrete slabs, stained by what is driven and stored there and crumbling into the ground at the edge.
                const on = vec2(sides.w, sides.x).add(look.z.mul(331)).toVar();
                const stains = noise(on.div(17)).mul(0.6).add(noise(on.div(4.3)).mul(0.4)).toVar();
                const joints = abs(fract(on.div(slab)).sub(0.5)).oneMinus().sub(0.5).mul(slab).toVar();
                const seams = smoothstep(footprint.add(0.16), 0.06, joints.x.min(joints.y)).mul(smoothstep(1.4, 0.4, footprint));
                const shade = chance(floor(on.div(slab))).sub(0.5).mul(0.12).mul(smoothstep(6, 2, footprint));
                const worked = colour.mul(shade.add(1)).mul(seams.mul(0.24).oneMinus()).mul(smoothstep(0.52, 0.8, stains).mul(0.32).oneMinus());
                const whole = smoothstep(0, 1, inner.div(4).add(stains.mul(1.6)).sub(0.75));
                colour.assign(mix(ground, worked, whole.mul(smoothstep(0.42, 0.2, stains).mul(0.4).oneMinus())));
            });
        });
        colour.assign(mix(ground, colour, covers));
        smooth.mulAssign(covers);
        flood.mulAssign(covers);
    });
    return { colour, smooth, flood };
}

// Whole sites from afar, as the mean of what is built there: ragged, thick in the middle, with fields round it.
function layDiscs(sheet: Sheet, head: Vec4, { at }: Look, ground: Vec3, isEarth: boolean): Vec3
{
    const colour = ground.toVar();
    const first = head.x.add(head.y.mul(2)).add(head.z.mul(3)).toVar();
    repeat(head.w, n =>
    {
        const [place, look] = [texelAt(sheet, first.add(n.mul(2))).toVar(), texelAt(sheet, first.add(n.mul(2)).add(1))];
        const from = at.sub(place.xy).toVar();
        const p = from.div(place.z).toVar();
        const out = length(p).toVar();
        If(out.lessThan(1.6), () =>
        {
            const rough = noise(p.mul(2.3).add(place.w)).mul(0.62).add(0.72).toVar();
            const edge = out.mul(rough).toVar();
            const kept = look.x.greaterThanEqual(wornFrom).select(float(0.4), float(1)).toVar();
            if (isEarth)
            {
                const field = noise(from.div(230)).toVar();
                const crop = mix(tone("cropGreen"), tone("cropGold"), smoothstep(0.35, 0.7, field));
                colour.assign(mix(colour, crop, smoothstep(1.35, 1, edge).mul(0.4).mul(kept)));
            }
            colour.assign(mix(colour, mix(tone("townYard"), tone("townPaving"), smoothstep(0.6, 0.1, edge)).mul(0.8), smoothstep(1.05, 0.8, edge).mul(0.6).mul(kept)));
        });
    });
    return colour;
}

/** What is laid on a planet's ground, for its material; null without the `settlements` feature. */
export function groundCover(planet: Planet): GroundCover | null
{
    const lights = nightLights(planet);
    if (!lights) {return null;}
    return pixel => cover(pixel, planet, lights);
}

type Lights = NonNullable<ReturnType<typeof nightLights>>;

function cover(pixel: GroundPixel, { terrain: { kind } }: Planet, lights: Lights): ReturnType<GroundCover>
{
    const { rise, footprint, sunHeight, colour: ground, sea } = pixel;
    const colour = ground.toVar();
    const smooth = float(0).toVar();
    const lamps = vec3(0).toVar();
    const floods = vec3(0).toVar();
    const land = sea.oneMinus().toVar();
    // They come on as the sun sets and are all lit by the end of dusk.
    const dark = smoothstep(0.06, -0.08, sunHeight).mul(land).toVar();
    const local = varying(attribute<"vec3">("position", "vec3"));
    /** How much of the pixel the finer charts have not shown yet, and how much of it any chart of streets and of main roads has. */
    const left = land.toVar();
    const shown: Float[] = [];
    for (const sheet of sheets)
    {
        const { cell, cells } = chartSizes[sheet.level] ?? { cell: 1, cells: 1 };
        const axis = (of: Vector3): Vec3 => uniform(of);
        const spot = offsetOn(sheet).add(vec3(dot(local, axis(sheet.east)), dot(local, axis(sheet.north)), dot(local, axis(sheet.up)))).div(rise).toVar();
        const at = spot.xy;
        const [from, to] = uses[sheet.level]?.fade ?? [1, 2];
        const share = smoothstep(to, from, footprint)
            .mul(smoothstep(edgeFade[1], edgeFade[0], max(abs(at.x), abs(at.y)).div(cell * cells / 2)))
            .mul(spot.z.greaterThan(0).select(float(1), float(0))).mul(left).toVar();
        shown.push(share);
        left.subAssign(share);
        If(share.greaterThan(0.002), () =>
        {
            const head = headAt(sheet, at);
            If(head.x.greaterThan(0), () =>
            {
                const look: Look = { at: at.toVar(), footprint, dark };
                const painted = ground.toVar();
                if (sheet.level === 0)
                {
                    const blocks = layBlocks(sheet, head, look, ground, kind === "earth");
                    painted.assign(blocks.colour);
                    smooth.addAssign(blocks.smooth.mul(share));
                    floods.addAssign(blocks.colour.mul(blocks.flood).mul(share));
                }
                else {painted.assign(layDiscs(sheet, head, look, ground, kind === "earth"));}
                // From orbit only the lamps show.
                If(sheet.level < 2 ? float(1).greaterThan(0) : dark.greaterThan(0), () =>
                {
                    const { paved, verge, road, lamps: light } = readStrips(sheet, head, look);
                    painted.assign(mix(painted, mix(ground, tone("roadDirt"), 0.5), verge.mul(0.45)));
                    painted.assign(mix(painted, road, paved));
                    smooth.assign(max(smooth, paved.mul(share)));
                    lamps.addAssign(light.mul(share));
                });
                colour.addAssign(painted.sub(ground).mul(share));
            });
        });
    }
    const [near = float(0), wide = float(0)] = shown;
    const glow = lights({ ...pixel, colour }, { streets: near, roads: near.add(wide) }).add(lamps.mul(dark)).add(floods.mul(floodlight));
    return { colour, smooth, glow };
}

/** What the charts have loaded, for the checks. */
export interface CoverStats {
    /** Whether a worker is still at work on one. */
    waiting: boolean;
    /** How long the last chart of each level took its worker, in milliseconds. */
    chartMs: number[];
    /** Whether a chart had no room for all of its shapes. */
    full: boolean;
}

const stats: CoverStats = { waiting: false, chartMs: sheets.map(() => 0), full: false };
/** The levels being drawn. */
const asked = new Set<number>();
/** The chart for orbit takes seconds, so it has a worker of its own and the near ones never wait for it. */
const workers: { near: Worker | null; far: Worker | null } = { near: null, far: null };

function show({ body, chart: { level, middle, texels, full }, blocks, pads, milliseconds }: ChartAnswer, planet: Planet): void
{
    asked.delete(level);
    stats.chartMs[level] = milliseconds;
    stats.full ||= full;
    const sheet = sheets[level];
    if (!sheet || planet.index !== body) {return;}
    const { image } = sheet.texture;
    image.data = texels;
    sheet.texture.needsUpdate = true;
    const [east, north] = tangents(middle);
    Object.assign(sheet, { planet, middle, axes: [east, north, middle] });
    sheet.east.set(...east);
    sheet.north.set(...north);
    sheet.up.set(...middle);
    const settled = settlementsOf(planet.terrain);
    settled.roads?.works.learn(blocks);
    settled.pads?.learn(pads);
    if (level === 0) {setPads(planet, pads);}
}

function ask(query: ChartQuery, planet: Planet): void
{
    const which = query.level === 2 ? "far" : "near";
    const worker = workers[which] ??= new ChartWorker({ name: location.search });
    asked.add(query.level);
    worker.addEventListener("message", (event: MessageEvent<ChartAnswer>) => { show(event.data, planet); }, { once: true });
    worker.postMessage(query);
}

/** Asks for the charts the camera's place calls for, one at a time from each worker; call once per frame. */
export function updateGroundCover(): void
{
    const planet = referenceBody();
    const height = surfaceDistance(planet, eye);
    const middle = unit(relative(planet, eye));
    let nearBusy = asked.has(0) || asked.has(1);
    for (const { level, planet: on, middle: before } of sheets)
    {
        const { below, move } = uses[level] ?? { below: 0, move: 1 };
        const { cell, cells } = chartSizes[level] ?? { cell: 1, cells: 1 };
        if (asked.has(level) || level < 2 && nearBusy || height > below) {continue;}
        const moved = Math.hypot(middle[0] - before[0], middle[1] - before[1], middle[2] - before[2]) * planet.radius;
        if (on === planet && moved < move * Math.min(cell * cells, planet.radius)) {continue;}
        ask({ body: planet.index, level, middle }, planet);
        if (level < 2) {nearBusy = true;}
    }
    stats.waiting = asked.size > 0;
}

/** A copy of what the charts have loaded. */
export function coverStats(): CoverStats
{
    return { ...stats, chartMs: [...stats.chartMs] };
}

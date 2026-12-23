import { abs, clamp, cos, cross, dot, exp, float, floor, Fn, fract, If, int, ivec2, max, min, mix, normalize, sin, smoothstep, sqrt, textureLoad, uniformArray, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { Color, DataTexture, DataUtils, HalfFloatType, NearestFilter, RGBAFormat } from "three/webgpu";

import { features } from "../features.ts";
import { referenceBody } from "../flight.ts";
import type { GroundGlow, GroundPixel } from "../ground.ts";
import { eye } from "../origin.ts";
import type { Role } from "../palette.ts";
import { color } from "../palette.ts";
import type { Planet } from "../system.ts";
import { planets, relative, surfaceDistance } from "../system.ts";
import { faceCount, faceDirection } from "../terrain.ts";
import type { LightGrid } from "./light-map.ts";
import { lightLayout, lightStride, silentFrom } from "./light-map.ts";
import type { LightAnswer, LightQuery } from "./site-worker.ts";
import SiteWorker from "./site-worker.ts?worker";
import { inset, siteCells, smallestAfar } from "./sites.ts";

// The settlements' lights on the night side, as light the ground gives off. The site map's worker
// lists the lit sites and they go into one small texture per planet (src/settlements/light-map.ts);
// the ground shader finds the site a pixel belongs to and draws its light, so nothing is built per
// patch and every level shows the same lights. A site is a glow that thins out from its middle with
// a street pattern in it. Whatever is finer than a pixel fades to its mean, and a site smaller than
// one is widened to it and dimmed, so nothing shimmers from orbit.
//
// The big sites of every planet are asked for once at the start, the small ones a face at a time
// once the camera is low enough to see them.

type Float = Node<"float">;
type Vec2 = Node<"vec2">;
type Vec3 = Node<"vec3">;
type Vec4 = Node<"vec4">;

/** The tint of each society's lights, from sodium to white. */
const tints: readonly Role[] = ["lightsAmber", "lightsIce", "lightsGold", "lightsWhite"];
/** Small places are asked for below this height, in metres; from higher up they are too small to show. */
const smallBelow = 700_000;
/** How far a site's light reaches past its radius. */
const spill = 2;
/** How much narrower than its mean width the narrowest cell of a grid is. */
const squeeze = 0.73;
/** The least radius a site is drawn with, in pixels. */
const leastPixels = 2;
/** Distances between streets and between main roads, and their widths, in metres. */
const streets = { apart: 170, width: 10 } as const;
const mainRoads = { apart: 1020, width: 24 } as const;
/** Distance between the lamps along a road and between the single lights in the blocks, in metres. */
const lampsApart = 42;
const lightsApart = 27;

/** A planet's lights: the texture and what has been asked for. */
interface LightMap {
    planet: Planet;
    texture: DataTexture;
    data: Uint16Array;
    /** Faces whose small sites have been asked for. */
    faces: Set<number>;
    /** Whether its big sites have been. */
    asked: boolean;
}

function makeLightMap(planet: Planet): LightMap
{
    const { width, height } = lightLayout(planet.terrain.kind);
    const data = new Uint16Array(width * height * 4);
    const texture = new DataTexture(data, width, height, RGBAFormat, HalfFloatType);
    texture.minFilter = texture.magFilter = NearestFilter;
    texture.needsUpdate = true;
    return { planet, texture, data, faces: new Set(), asked: false };
}

const lightMaps = features.settlements ? planets.map(makeLightMap) : [];

function hash(p: Vec2): Float
{
    const q = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();
    q.addAssign(dot(q, q.yzx.add(33.33)));
    return fract(q.x.add(q.y).mul(q.z));
}

// Value noise from 0 to 1.
const noise = Fn(([p]: [Vec2]) =>
{
    const cell = floor(p).toVar();
    const f = fract(p).toVar();
    const u = f.mul(f).mul(f.mul(-2).add(3)).toVar();
    return mix(mix(hash(cell), hash(cell.add(vec2(1, 0))), u.x), mix(hash(cell.add(vec2(0, 1))), hash(cell.add(1)), u.x), u.y);
});

/** A unit direction on its cube face: the face, the place across it from 0 to 1 and the direction along the face's axes and its normal. */
interface FaceSpot {
    face: Float;
    across: Vec2;
    local: Vec3;
}

// The inverse of terrain.ts's faceDirection.
function faceSpot(up: Vec3): FaceSpot
{
    const size = abs(up).toVar();
    const isX = size.x.greaterThanEqual(size.y).and(size.x.greaterThanEqual(size.z)).toVar();
    const isY = size.y.greaterThanEqual(size.z).toVar();
    const major = isX.select(up.x, isY.select(up.y, up.z)).toVar();
    const side = major.lessThan(0).select(float(-1), float(1)).toVar();
    const local = vec3(isX.select(vec2(up.z.mul(side).negate(), up.y), isY.select(vec2(up.x, up.z.mul(side).negate()), vec2(up.x.mul(side), up.y))), abs(major)).toVar();
    const squares = local.xy.mul(local.xy).toVar();
    const apart = squares.x.sub(squares.y).mul(2).toVar();
    const root = sqrt(max(apart.add(3).mul(apart.add(3)).sub(squares.x.mul(24)), 0));
    const across = local.xy.mul(sqrt(vec2(12).div(vec2(apart.add(3), float(3).sub(apart)).add(root))));
    const face = isX.select(float(0), isY.select(float(2), float(4))).add(side.lessThan(0).select(float(1), float(0)));
    return { face: face.toVar(), across: clamp(across.mul(0.5).add(0.5), 0, 0.999_999).toVar(), local };
}

// terrain.ts's faceDirection along the face's own axes and its normal.
function directionOn(across: Vec2): Vec3
{
    const p = across.mul(2).sub(1).toVar();
    const q = p.mul(p).toVar();
    return vec3(p.mul(sqrt(float(0.5).sub(q.yx.div(6)))), sqrt(float(1).sub(q.x.add(q.y).div(2)).add(q.x.mul(q.y).div(3))));
}

// Lit roads along one axis, as the light a pixel gets from them: each stretch between two crossings
// is lit or dark, by the share that is lit there, and up close it is a string of lamps. Their mean
// once they are finer than a pixel.
function roads(across: Float, along: Float, { apart, width }: { apart: number; width: number }, share: Float, footprint: Float): Float
{
    const wide = footprint.mul(1.5).max(width).toVar();
    const line = floor(across.div(apart).add(0.5)).toVar();
    const away = abs(across.sub(line.mul(apart)));
    const covered = smoothstep(wide.mul(0.3), wide, away).oneMinus().mul(float(width).div(wide));
    const lit = smoothstep(-0.1, 0.1, share.sub(hash(vec2(line, floor(along.div(apart))).add(apart))));
    const lamp = smoothstep(0.08, 0.4, abs(fract(along.div(lampsApart)).sub(0.5))).oneMinus().mul(1.7).add(0.25);
    return mix(covered.mul(lit).mul(mix(lamp, float(1), smoothstep(6, 20, footprint))), share.mul(width * 1.3 / apart), smoothstep(apart * 0.2, apart * 0.5, footprint));
}

// The light of a site at p metres from its middle, 1 about its brightest, and how pale it is: thick
// in the middle, ragged towards the edge, along streets and main roads and in the blocks between.
function pattern(p: Vec2, radius: Float, silent: Float, footprint: Float): Vec2
{
    const bend = vec2(noise(p.div(900)), noise(p.div(900).add(71))).sub(0.5).mul(400);
    const bent = p.add(bend).toVar();
    const rough = noise(p.div(radius).mul(3.1).add(17)).add(noise(p.div(radius).mul(7.3).add(41)).mul(0.5)).div(1.5).toVar();
    const out = p.length().div(radius).mul(rough.mul(0.9).add(0.6)).toVar();
    const town = smoothstep(0.2, 1.1, out).oneMinus().toVar();
    const core = exp(out.mul(out).mul(-9)).toVar();

    // Where nobody is home, everything runs.
    const share = town.mul(0.75).add(0.2).max(silent).toVar();
    const street = max(roads(bent.x, bent.y, streets, share, footprint), roads(bent.y, bent.x, streets, share, footprint));
    const main = max(roads(bent.x, bent.y, mainRoads, float(1), footprint), roads(bent.y, bent.x, mainRoads, float(1), footprint));
    // Single lights in the blocks between, each a lamp or a window.
    const spot = bent.div(lightsApart).toVar();
    const which = floor(spot).toVar();
    const light = hash(which.add(131)).toVar();
    const away = fract(spot).sub(0.5).sub(vec2(hash(which.add(7)), hash(which.add(59))).sub(0.5).mul(0.6)).length().mul(lightsApart);
    const small = footprint.max(2.5).toVar();
    const dots = smoothstep(small.mul(0.4), small.mul(1.3), away).oneMinus().mul(smoothstep(share.oneMinus(), 1.3, light)).mul(float(2.5).div(small)).mul(2.4);
    const blocks = mix(dots, share.mul(0.07), smoothstep(4, 14, footprint)).toVar();

    const strength = street.mul(0.8).add(main).add(blocks).mul(town.mul(0.8).add(core.mul(0.8)));
    return vec2(strength, blocks.mul(hash(which.add(23))));
}

function shine({ up, footprint, sunHeight, colour, sea }: GroundPixel, { planet: { radius, terrain }, texture }: LightMap): Vec3
{
    const light = vec3(0).toVar();
    // They come on as the sun sets and are all lit by the end of dusk.
    const dark = smoothstep(0.06, -0.08, sunHeight).mul(sea.oneMinus()).toVar();
    If(dark.greaterThan(0), () =>
    {
        const { face, across, local } = faceSpot(up);
        const texel = vec4(0).toVar();
        const centre = vec3(0, 0, 1).toVar();
        const reach = float(1).toVar();
        const shown = float(0).toVar();
        const nearest = float(1).toVar();
        const pick = ({ perFace, row }: LightGrid): void =>
        {
            const cell = floor(across.mul(perFace)).toVar();
            const found = (textureLoad(texture, ivec2(int(face.mul(perFace).add(cell.x)), int(cell.y.add(row)))) as Vec4).toVar();
            If(found.z.greaterThan(0), () =>
            {
                // Light may not reach the cell's edge, where the next cell knows nothing of it.
                const room = Math.PI / 2 * radius / perFace * inset * squeeze;
                const wide = found.z.mul(spill).max(footprint.mul(leastPixels)).min(room).toVar();
                const middle = directionOn(cell.add(0.5).add(found.xy).div(perFace)).toVar();
                const away = local.sub(middle).length().mul(radius).div(wide).toVar();
                If(away.lessThan(nearest), () =>
                {
                    nearest.assign(away);
                    texel.assign(found);
                    centre.assign(middle);
                    reach.assign(wide);
                    shown.assign(smoothstep(room, room * 1.7, footprint.mul(leastPixels)).oneMinus());
                });
            });
        };
        lightLayout(terrain.kind).grids.forEach(pick);

        If(nearest.lessThan(1).and(shown.greaterThan(0)), () =>
        {
            const size = texel.z;
            const silent = texel.w.greaterThanEqual(silentFrom).select(float(1), float(0)).toVar();
            const society = texel.w.sub(silent.mul(silentFrom));
            const tint = (uniformArray(tints.map(role => new Color(color(role))), "color").element(int(society)) as unknown as Vec3).toVar();

            // Metres from the site's middle along the ground, turned by the site.
            const east = normalize(vec3(1, 0, 0).sub(centre.mul(centre.x))).toVar();
            const offset = local.sub(centre).mul(radius).toVar();
            const flat = vec2(dot(offset, east), dot(offset, cross(centre, east))).toVar();
            const turn = size.mul(12.9898).toVar();
            const p = vec2(flat.x.mul(cos(turn)).sub(flat.y.mul(sin(turn))), flat.x.mul(sin(turn)).add(flat.y.mul(cos(turn)))).toVar();

            const edge = nearest.mul(nearest).oneMinus().toVar();
            const glow = edge.mul(edge).toVar();
            // From far off the eye is used to the dark: the whole site reads as one light.
            const far = smoothstep(0.12, 0.7, footprint.div(size)).toVar();
            const point = glow.mul(min(size.mul(spill).div(reach), 1)).mul(size.div(1100).pow(0.7)).toVar();
            const seen = vec2(0).toVar();
            If(far.lessThan(1), () =>
            {
                seen.assign(pattern(p, size, silent, footprint));
                seen.x.mulAssign(smoothstep(20, 400, footprint).mul(7).add(1.2).mul(smoothstep(0, 0.35, edge)));
            });
            // On the ground it is only the light the lamps throw, not the lamps.
            seen.x.mulAssign(smoothstep(0, 1.2, footprint).mul(0.75).add(0.25));
            const strength = mix(seen.x, point.mul(3.4), far).mul(silent.mul(0.35).add(1)).toVar();
            const pool = colour.mul(glow.mul(glow)).mul(far.oneMinus()).mul(0.14);
            // The brightest lights go pale, as a camera sees them.
            const bright = mix(tint, vec3(1), smoothstep(0.8, 2.6, strength).mul(0.5).max(seen.y.mul(0.7).min(0.7)));
            light.assign(bright.mul(strength).add(pool.mul(tint)).mul(dark).mul(shown));
        });
    });
    return light;
}

/** The light a planet's settlements give the ground, for its material; null without the `settlements` feature. */
export function nightLights(planet: Planet): GroundGlow | null
{
    const map = lightMaps[planet.index];
    return map ? pixel => shine(pixel, map) : null;
}

/** What the lights have loaded, for the checks. */
export interface LightStats {
    /** Lit sites in the textures. */
    sites: number;
    /** Whether the worker is still at work on some. */
    waiting: boolean;
    /** The longest the worker took for one answer. */
    worstMs: number;
}

const stats: LightStats = { sites: 0, waiting: false, worstMs: 0 };
let worker: Worker | null = null;

function store({ body, lights, milliseconds }: LightAnswer): void
{
    stats.waiting = false;
    stats.worstMs = Math.max(stats.worstMs, milliseconds);
    stats.sites += lights.length / lightStride;
    const { data, texture } = lightMaps[body] as LightMap;
    const { width } = texture.image;
    for (let n = 0; n < lights.length; n += lightStride)
    {
        const [column = 0, row = 0, ...texel] = lights.subarray(n, n + lightStride);
        data.set(texel.map(value => DataUtils.toHalfFloat(value)), (row * width + column) * 4);
    }
    texture.needsUpdate = true;
}

function ask(query: LightQuery): void
{
    if (!worker)
    {
        worker = new SiteWorker();
        worker.addEventListener("message", (event: MessageEvent<LightAnswer>) => { store(event.data); });
    }
    stats.waiting = true;
    worker.postMessage(query);
}

// The face nearest the camera whose small sites are still missing, among those with ground above the horizon.
function nextFace({ planet, faces }: LightMap): number | null
{
    const { x, y, z } = relative(planet, eye);
    const distance = Math.hypot(x, y, z);
    // A face's corners are 55 degrees from its middle.
    const furthest = Math.acos(Math.min(1, planet.radius / distance)) + 0.96;
    let best: number | null = null;
    let bestAngle = Math.min(furthest, Math.PI);
    for (let face = 0; face < faceCount; face++)
    {
        if (faces.has(face)) {continue;}
        const [a = 0, b = 0, c = 0] = faceDirection(face, 0, 0, [0, 0, 0]);
        const angle = Math.acos(Math.max(-1, Math.min(1, (a * x + b * y + c * z) / distance)));
        if (angle < bestAngle) {[best, bestAngle] = [face, angle];}
    }
    return best;
}

/** Asks for the lights the camera's place calls for, one query at a time; call once per frame. */
export function updateNightLights(): void
{
    if (stats.waiting) {return;}
    const near = lightMaps[referenceBody().index];
    const missing = near?.asked === false ? near : lightMaps.find(({ asked }) => !asked);
    if (missing)
    {
        missing.asked = true;
        ask({ body: missing.planet.index, face: null });
        return;
    }
    if (!near || surfaceDistance(near.planet, eye) > smallBelow) {return;}
    const { kind } = near.planet.terrain;
    if (siteCells(kind).at(-1)?.kinds.includes(smallestAfar(kind))) {return;}
    const face = nextFace(near);
    if (face === null) {return;}
    near.faces.add(face);
    ask({ body: near.planet.index, face });
}

/** A copy of what the lights have loaded. */
export function lightStats(): LightStats
{
    return { ...stats };
}

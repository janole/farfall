import { fract, renderGroup, smoothstep, uniform } from "three/tsl";
import type { BufferGeometry, Material } from "three/webgpu";
import { BufferAttribute, BufferGeometry as Geometry, Color, Mesh, Sphere, Vector3 } from "three/webgpu";

import { clock } from "../clock.ts";
import { features } from "../features.ts";
import { referenceBody } from "../flight.ts";
import { makeLampGeometry, makeLampMaterial } from "../lamps.ts";
import { eye } from "../origin.ts";
import { color } from "../palette.ts";
import { scene } from "../renderer.ts";
import { ask } from "../settlements/ask.ts";
import type { Site } from "../settlements/sites.ts";
import { askForShadows, shadowLayer } from "../shadows.ts";
import { daylight } from "../surroundings.ts";
import type { Planet } from "../system.ts";
import { relative } from "../system.ts";
import { ready } from "../warm-up.ts";
import type { Body, WorldVec } from "../world.ts";
import { addBody, removeBody } from "../world.ts";
import { makeCastMaterial, makeWorksMaterial, updateLook } from "./look.ts";
import { makePlumeGeometry, makePlumeMaterials, plumeReach, updatePlumes } from "./plumes.ts";
import type { WorksMesh } from "./works.ts";

// Works on screen, the `industry` feature. Where they are comes from the site map
// (src/settlements/sites.ts), which also gives them level ground, a road, a pad and a name; what
// stands on them is built by the settlements' worker (src/industry/works.ts). Each site near the
// camera is one mesh, a simple one from afar and the full one close up, with a mesh for its lights
// and one for its plumes; within the shadows' reach the simple one casts them.

/** The works near the camera, for the checks. */
export interface IndustryStats {
    /** Sites loaded, and those with their full mesh. */
    sites: number;
    full: number;
    /** Meshes still to come. */
    waiting: number;
    /** Draw calls in the last frame, those into the shadow maps among them, and the triangles of the meshes shown, casters not counted. */
    draws: number;
    triangles: number;
    lamps: number;
    plumes: number;
}

/** Sites are drawn within this distance, in metres, and kept a little further out. */
const drawnWithin = 40_000;
const keptWithin = 46_000;
/** Sites are looked for again once the camera has moved this far, in metres. */
const lookStep = 4000;
/** The full mesh is asked for and shown within these distances, in metres, and dropped beyond the last. */
const full = { asked: 6500, shown: 3600, kept: 9000 } as const;
/** Sites cast shadows within this distance of their edge, in metres. */
const castsWithin = 900;

/** Meshes that share a site's place. */
interface Placed {
    mesh: Mesh;
    body: Body;
}

interface Works {
    site: Site;
    planet: Planet;
    /** Null until it has come. */
    far: Placed | null;
    near: Placed | null;
    cast: Placed | null;
    lamps: Placed | null;
    plumes: Placed | null;
    /** What marks the plumes' depth. */
    marks: Placed | null;
    counts: { lamps: number; plumes: number };
    asked: boolean;
}

const blink = uniform(0).setGroup(renderGroup);
const works = new Map<number, Works>();
let materials: { works: Material; cast: Material; lamps: Material; plumes: { seen: Material; depth: Material } } | null = null;
let around: { body: Planet; at: WorldVec } | null = null;
let looking = false;
let shown = true;
let waiting = 0;
let [draws, drawsBefore] = [0, 0];

/** A floodlight's beat is this; a warning light's is where in the blink it comes, from 0 to 1. */
const steady = -1;

function makeMaterials(): NonNullable<typeof materials>
{
    return {
        works: makeWorksMaterial(),
        cast: makeCastMaterial(),
        lamps: makeLampMaterial({ width: 1.2, least: 2.4, seenTo: [16_000, 34_000], glow: beat =>
        {
            const phase = fract(blink.add(beat));
            const flash = smoothstep(0, 0.12, phase).mul(smoothstep(0.62, 0.4, phase)).mul(3).add(0.2);
            const night = daylight.oneMinus();
            // By day only the warning lights show, faintly.
            return beat.lessThan(0).select(night.mul(0.6), flash.mul(night.mul(0.85).add(0.15)));
        } }),
        plumes: makePlumeMaterials(),
    };
}

function count(): void
{
    draws++;
}

function put(planet: Planet, { centre }: Site, geometry: BufferGeometry, material: Material): Placed
{
    const mesh = new Mesh(geometry, material);
    mesh.visible = false;
    mesh.onBeforeRender = count;
    scene.add(mesh);
    const { x, y, z } = planet.position;
    return { mesh, body: addBody(mesh, { x: x + centre.x, y: y + centre.y, z: z + centre.z }) };
}

function drop(placed: Placed | null): null
{
    if (placed)
    {
        scene.remove(placed.mesh);
        removeBody(placed.body);
        placed.mesh.geometry.dispose();
    }
    return null;
}

function geometryOf({ position, normal, uv, tint, look, indices }: WorksMesh): BufferGeometry
{
    const geometry = new Geometry();
    for (const [name, list, size] of [["position", position, 3], ["normal", normal, 3], ["uv", uv, 2], ["tint", tint, 3], ["look", look, 3]] as const) {geometry.setAttribute(name, new BufferAttribute(list, size));}
    geometry.setIndex(new BufferAttribute(indices, 1));
    return geometry;
}

// A mesh whose vertices are moved in the shader has to be told how far they go.
function bounded(geometry: BufferGeometry, more: number): BufferGeometry
{
    geometry.computeBoundingSphere();
    const { center, radius } = geometry.boundingSphere ?? new Sphere(new Vector3(), 0);
    geometry.boundingSphere = new Sphere(center, radius + more);
    return geometry;
}

function dress(into: Works, mesh: WorksMesh, far: boolean): void
{
    const { site, planet } = into;
    materials ??= makeMaterials();
    const built = put(planet, site, geometryOf(mesh), materials.works);
    built.mesh.receiveShadow = features.groundShadows;
    if (!far)
    {
        into.near = built;
        return;
    }
    into.far = built;
    if (features.groundShadows)
    {
        into.cast = put(planet, site, built.mesh.geometry, materials.cast);
        into.cast.mesh.layers.set(shadowLayer);
        into.cast.mesh.castShadow = true;
    }
    const { lamps, plumes } = mesh;
    into.counts = { lamps: lamps.length, plumes: plumes.length };
    if (lamps.length > 0)
    {
        const tints = { warning: new Color(color("warnLamp")), flood: new Color(color("worksLamp")) };
        const geometry = makeLampGeometry(lamps.map(({ at, kind }) =>
        {
            const { r, g, b } = tints[kind];
            // A site's warning lights blink together, but not with its neighbour's.
            return { at, tint: [r, g, b], beat: kind === "flood" ? steady : site.id % 100 / 100 };
        }));
        into.lamps = put(planet, site, bounded(geometry, 20), materials.lamps);
        into.lamps.mesh.renderOrder = 4;
    }
    if (plumes.length > 0)
    {
        const geometry = bounded(makePlumeGeometry(plumes), Math.max(...plumes.map(plumeReach)));
        into.plumes = put(planet, site, geometry, materials.plumes.seen);
        into.plumes.mesh.renderOrder = 3;
        into.marks = put(planet, site, geometry, materials.plumes.depth);
        into.marks.mesh.renderOrder = 5;
    }
}

async function fetch(into: Works, far: boolean): Promise<void>
{
    into.asked = true;
    waiting++;
    const mesh = await ask({ ask: "works", body: into.planet.index, site: into.site, far });
    waiting--;
    into.asked = false;
    // The camera may have left since.
    if (works.get(into.site.id) === into) {dress(into, mesh, far);}
}

function forget(id: number, gone: Works): void
{
    works.delete(id);
    // Some share a geometry, which can be disposed of twice.
    for (const placed of [gone.cast, gone.far, gone.near, gone.lamps, gone.plumes, gone.marks]) {drop(placed);}
}

function gap(a: WorldVec, b: WorldVec): number
{
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function look(body: Planet, at: WorldVec): void
{
    if (looking || around?.body === body && gap(around.at, at) < lookStep) {return;}
    around = { body, at };
    if (Math.hypot(at.x, at.y, at.z) > body.radius + keptWithin) {return;}
    looking = true;
    void ask({ ask: "places", body: body.index, position: at, within: { plant: keptWithin, mine: keptWithin, geothermal: keptWithin } }).then(places =>
    {
        looking = false;
        for (const { site } of places)
        {
            if (!works.has(site.id)) {works.set(site.id, { site, planet: body, far: null, near: null, cast: null, lamps: null, plumes: null, marks: null, counts: { lamps: 0, plumes: 0 }, asked: false });}
        }
    });
}

/** Loads the works near the camera and shows them as they are seen from there; call once per frame after the camera is placed and before shadows are. */
export function updateIndustry(): void
{
    if (!features.industry || !features.settlements || !features.roads) {return;}
    [draws, drawsBefore] = [0, draws];
    // A blink every second and a half or so.
    blink.value = clock.play / 1.6 % 1;
    updateLook();
    updatePlumes();
    const body = referenceBody();
    const at = relative(body, eye);
    look(body, at);
    const near = [...works.values()].map(each => ({ each, away: each.planet === body ? gap(each.site.centre, at) : Infinity })).sort((a, b) => a.away - b.away);
    for (const { each, away } of near)
    {
        if (away > keptWithin + lookStep)
        {
            forget(each.site.id, each);
            continue;
        }
        // One at a time, the nearest first.
        if (waiting === 0 && away < drawnWithin)
        {
            if (!each.far) {void fetch(each, true);}
            else if (!each.near && away < full.asked) {void fetch(each, false);}
        }
        if (away > full.kept) {each.near = drop(each.near);}
        const whole = each.near !== null && away < full.shown;
        const seen = shown && away < drawnWithin;
        const casts = seen && away < each.site.radius + castsWithin;
        if (each.near) {each.near.mesh.visible = seen && whole && ready(each.near.mesh);}
        if (each.far) {each.far.mesh.visible = seen && !whole && ready(each.far.mesh);}
        if (each.cast) {each.cast.mesh.visible = casts;}
        if (each.lamps) {each.lamps.mesh.visible = seen && ready(each.lamps.mesh);}
        if (each.plumes) {each.plumes.mesh.visible = seen && ready(each.plumes.mesh);}
        if (each.marks) {each.marks.mesh.visible = seen && ready(each.marks.mesh);}
        if (casts && each.cast) {askForShadows();}
    }
}

/** Shows or hides everything built on works, for comparing frame times. */
export function setIndustry(on: boolean): void
{
    shown = on;
}

/** What is loaded and what the last frame drew. */
export function industryStats(): IndustryStats
{
    const all = [...works.values()];
    const triangles = (placed: Placed | null): number => placed?.mesh.visible ? (placed.mesh.geometry.index?.count ?? 0) / 3 : 0;
    return {
        sites: all.filter(({ far }) => far).length,
        full: all.filter(({ near }) => near).length,
        waiting: waiting + all.filter(({ far, site }) => !far && around !== null && gap(site.centre, around.at) < drawnWithin).length,
        draws: Math.max(draws, drawsBefore),
        triangles: all.reduce((sum, { far, near, lamps, plumes }) => sum + triangles(far) + triangles(near) + triangles(lamps) + triangles(plumes), 0),
        lamps: all.reduce((sum, { counts }) => sum + counts.lamps, 0),
        plumes: all.reduce((sum, { counts }) => sum + counts.plumes, 0),
    };
}

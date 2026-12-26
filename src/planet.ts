import { BufferAttribute, BufferGeometry, Frustum, Mesh, Sphere } from "three/webgpu";

import { features } from "./features.ts";
import type { GroundMaterials } from "./ground.ts";
import { makeGround, patchFade, placePatch, plainGround } from "./ground.ts";
import { onPatch, requestPatch } from "./ground-worker.ts";
import { eye } from "./origin.ts";
import type { QuadNode } from "./quadtree.ts";
import { beyondHorizon, makeRoots, nodeDistance, refine } from "./quadtree.ts";
import type { Backend } from "./renderer.ts";
import { scene, viewFrustum } from "./renderer.ts";
import { groundCover } from "./settlements/ground-cover.ts";
import type { Planet } from "./system.ts";
import { landable, relative } from "./system.ts";
import type { PatchData } from "./terrain.ts";
import { patchIndices, patchTriangles } from "./terrain.ts";
import { ready } from "./warm-up.ts";
import type { Body, WorldVec } from "./world.ts";
import { addBody, removeBody } from "./world.ts";

// The planets on screen: each one's quadtrees from src/quadtree.ts, drawn with patches the worker
// builds. Each frame every tree is refined for the camera, every node is tested against the
// horizon and the view, and the visible ones without a patch are requested, coarse levels first. A
// node is drawn in place of its children until all four of them can be drawn, so no hole opens
// while patches are on their way. Built patches stay cached for a while after they leave the screen.
// A far planet's trees never split, so it is drawn with its six root patches. The trees work
// relative to their planet's centre; the camera's offset from it is taken in 64 bits once a frame.
//
// When patches replace others over the same ground, finer ones splitting a parent or a parent
// taking back its children, the two cross-fade over a few frames instead of popping: each pixel
// shows one or the other by a fixed threshold, so nothing shows through. Patches that come into
// view with nothing before them show at once.
//
// A planet's shaders are compiled in the background once it has its first patch, those of what is in
// view first. Until then a plain stand-in is drawn, one for all planets, and patches replace each
// other without a cross-fade.

/** What the planets drew in the last frame, and the worst so far. */
export interface PlanetStats {
    patches: number;
    triangles: number;
    /** Visible leaves that neither they nor an ancestor could cover; only before the roots arrive. */
    holes: number;
    peakPatches: number;
    peakTriangles: number;
    /** Patches built, and the worker's mean and worst time per patch. */
    built: number;
    meanBuildMs: number;
    worstBuildMs: number;
    cached: number;
    /** Patches still to come, and planets in view whose shaders are. */
    waiting: number;
}

interface Patch {
    key: string;
    mesh: Mesh;
    ground: GroundMaterials;
    body: Body;
    level: number;
    /** The last frame a node needed it. */
    used: number;
    /** The frame its cross-fade began, in or out; -Infinity when it isn't fading. */
    fadeStart: number;
}

/** Frames a cross-fade between patches over the same ground takes. */
const fadeFrames = 16;

// How a node stands to the camera: hidden behind the horizon, out of view but built at low
// priority, so a fast turn finds its ground ready, near enough to the view to build ahead of a
// turn, or in view and drawn. All the ground above the horizon is built, not only what is near:
// a node is drawn whole until all its children can be, so one missing patch far off would put a
// coarse parent under the camera.
const hidden = 0, around = 1, nearView = 2, inView = 3;
type Sight = typeof hidden | typeof around | typeof nearView | typeof inView;

/** Requests kept in flight; enough to keep the worker busy, few enough that priorities stay fresh. */
const inFlight = 8;
/** Patches kept built; level 0 is never dropped, so there is always something to draw. */
const cacheLimit = 1500;
/** Requests also go out for patches this many of their distances outside the view, ahead of turns. */
const lookAhead = 0.5;

const indices = patchIndices();
const grounds = landable.map(body => makeGround(body.terrain, groundCover(body)));

/** The radius over the distance from which a planet is drawn with its own ground at first, not the stand-in. */
let ownGroundFrom = 0;

/** Fits the grounds to the backend; call once before the first update. */
export function startPlanets(backend: Backend): void
{
    if (backend === "webgpu") {return;}
    // WebGL can compile a program in the background, but some drivers finish it only when it is first
    // drawn, which holds the picture up for over half a second with one as large as a ground's. So a
    // planet gets by with one, as the fading one draws a settled patch whole, and it isn't drawn for
    // a planet about a dozen pixels wide, which may only be passed by.
    for (const ground of grounds) {ground.solid = ground.fading;}
    ownGroundFrom = 0.01;
}
const trees = landable.map(body => ({ body, roots: makeRoots(body.index, body.terrain) }));
const patches = new Map<string, Patch>();
const waiting = new Set<string>();
/** Planets drawn with the stand-in, as their own ground isn't compiled yet or not worth its first draw. */
const unready = new Set<Planet>();
const arrived: PatchData[] = [];
const sight = new Map<QuadNode, Sight>();
/** The camera relative to the centre of the planet being surveyed. */
let localEye: WorldVec = { x: 0, y: 0, z: 0 };
const coverable = new Set<QuadNode>();
const frustum = new Frustum();
const sphere = new Sphere();
let frame = 0;
let drawn: Patch[] = [];
/** Patches no longer needed, still drawn while the ones over their ground fade in. */
let leaving: Patch[] = [];
const stats: PlanetStats = { patches: 0, triangles: 0, holes: 0, peakPatches: 0, peakTriangles: 0, built: 0, meanBuildMs: 0, worstBuildMs: 0, cached: 0, waiting: 0 };

onPatch(patch => { arrived.push(patch); });

interface Wanted {
    node: QuadNode;
    distance: number;
    /** Out of view: built after everything in or near it. */
    behind: boolean;
}

function request(node: QuadNode): void
{
    requestPatch({ key: node.key, body: node.body, face: node.face, level: node.level, x: node.x, y: node.y });
    waiting.add(node.key);
}

function level(key: string): number
{
    return Number(key.split("/")[2]);
}

function bodyOf(key: string): Planet
{
    return landable[Number(key.split("/")[0])] ?? landable[0] as Planet;
}

function store(data: PatchData): void
{
    waiting.delete(data.key);
    stats.meanBuildMs = (stats.meanBuildMs * stats.built + data.milliseconds) / (stats.built + 1);
    stats.worstBuildMs = Math.max(stats.worstBuildMs, data.milliseconds);
    stats.built++;
    if (patches.has(data.key)) {return;}
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(data.positions, 3));
    const normal = new BufferAttribute(data.normals, 3);
    geometry.setAttribute("normal", normal);
    geometry.setAttribute("tilt", data.tilts ? new BufferAttribute(data.tilts, 3) : normal);
    geometry.setAttribute("traits", new BufferAttribute(data.colours, 4));
    geometry.setAttribute("climate", new BufferAttribute(data.climate, 4));
    geometry.setAttribute("detail", new BufferAttribute(data.details, 3));
    geometry.setAttribute("water", new BufferAttribute(data.water, 4));
    geometry.setAttribute("warp", new BufferAttribute(data.warps, 4));
    geometry.setIndex(new BufferAttribute(indices, 1));
    const planet = bodyOf(data.key);
    const ground = grounds[planet.index] as GroundMaterials;
    const mesh = new Mesh(geometry, ground.solid);
    placePatch(mesh, planet, data.origin, level(data.key));
    // The quadtree culls against the view; three.js needn't test again.
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.receiveShadow = features.groundShadows;
    scene.add(mesh);
    ready(mesh, plainGround(), "first");
    if (!ready(mesh, ground.solid, "later")) {unready.add(planet);}
    ready(mesh, ground.fading, "later");
    const centre = planet.position;
    const [x, y, z] = [centre.x + data.origin[0], centre.y + data.origin[1], centre.z + data.origin[2]];
    patches.set(data.key, { key: data.key, mesh, ground, body: addBody(mesh, { x, y, z }), level: level(data.key), used: frame, fadeStart: -Infinity });
}

function drop(key: string, patch: Patch): void
{
    scene.remove(patch.mesh);
    removeBody(patch.body);
    patch.mesh.geometry.dispose();
    patches.delete(key);
}

// Behind the horizon of the lowest ground, or how near the view it is.
function look(node: QuadNode): Sight
{
    if (beyondHorizon(node, localEye)) {return hidden;}
    const { centre, radius } = node;
    sphere.center.set(centre.x - localEye.x, centre.y - localEye.y, centre.z - localEye.z);
    sphere.radius = radius;
    if (frustum.intersectsSphere(sphere)) {return inView;}
    sphere.radius = radius + lookAhead * sphere.center.length();
    return frustum.intersectsSphere(sphere) ? nearView : around;
}

// Notes each node's sight, collects requests, and works out bottom-up which nodes could be drawn
// in full: a leaf with its patch, or a node whose children all could be, or that has its own.
function survey(node: QuadNode, wanted: Wanted[]): boolean
{
    const seen = look(node);
    sight.set(node, seen);
    if (seen === hidden) {return true;}
    const patch = patches.get(node.key);
    if (patch) {patch.used = frame;}
    else if (!waiting.has(node.key)) {wanted.push({ node, distance: nodeDistance(node, localEye), behind: seen === around });}
    let children = node.children !== null;
    for (const child of node.children ?? []) {children = survey(child, wanted) && children;}
    if (children) {coverable.add(node);}
    return children || patch !== undefined || seen !== inView;
}

function emit(node: QuadNode): void
{
    if (sight.get(node) !== inView) {return;}
    const patch = patches.get(node.key);
    if (node.children && (coverable.has(node) || !patch))
    {
        if (!patch && !coverable.has(node)) {stats.holes++;}
        for (const child of node.children) {emit(child);}
    }
    else if (patch) {drawn.push(patch);}
    else {stats.holes++;}
}

// Whether two patch keys cover some of the same ground: one is the other or an ancestor of it.
function overlaps(a: string, b: string): boolean
{
    const [ab, af, al = 0, ax = 0, ay = 0] = a.split("/").map(Number);
    const [bb, bf, bl = 0, bx = 0, by = 0] = b.split("/").map(Number);
    if (ab !== bb || af !== bf) {return false;}
    const shift = Math.abs(al - bl);
    return al <= bl ? (bx >> shift === ax && by >> shift === ay) : (ax >> shift === bx && ay >> shift === by);
}

// Starts cross-fades between the patches that came and went this frame over the same ground,
// and sets every drawn patch's material and share.
function crossFade(before: Patch[]): void
{
    const now = new Set(drawn);
    const gone = before.filter(patch => !now.has(patch));
    const was = new Set(before);
    leaving = leaving.filter(patch => !now.has(patch) && patches.get(patch.key) === patch && frame - patch.fadeStart < fadeFrames);
    for (const patch of drawn)
    {
        if (was.has(patch)) {continue;}
        const replaced = unready.has(bodyOf(patch.key)) || !ready(patch.mesh, patch.ground.fading, "now") ? [] : gone.filter(old => overlaps(old.key, patch.key));
        patch.fadeStart = replaced.length > 0 ? frame : -Infinity;
        for (const old of replaced)
        {
            if (leaving.includes(old)) {continue;}
            old.fadeStart = frame;
            leaving.push(old);
        }
    }
    for (const patch of drawn)
    {
        const progress = (frame - patch.fadeStart) / fadeFrames;
        patch.mesh.material = progress < 1 ? patch.ground.fading : patch.ground.solid;
        patchFade(patch.mesh, progress, true);
    }
    for (const patch of leaving)
    {
        patch.used = frame;
        patch.mesh.material = patch.ground.fading;
        patchFade(patch.mesh, (frame - patch.fadeStart) / fadeFrames, false);
    }
}

function evict(): void
{
    if (patches.size <= cacheLimit) {return;}
    const old = [...patches].filter(([, patch]) => patch.used < frame && patch.level > 0).sort((a, b) => a[1].used - b[1].used);
    for (const [key, patch] of old.slice(0, patches.size - cacheLimit)) {drop(key, patch);}
}

/** Chooses, requests and shows the patches for the camera's current pose; call once per frame before drawing. */
export function updatePlanet(): void
{
    frame++;
    for (const data of arrived.splice(0)) {store(data);}
    viewFrustum(frustum);
    sight.clear();
    coverable.clear();
    const wanted: Wanted[] = [];
    for (const { body, roots } of trees)
    {
        localEye = relative(body, eye);
        for (const root of roots)
        {
            refine(root, localEye);
            // The roots are always built, so every planet always has something to fall back on.
            if (!patches.has(root.key) && !waiting.has(root.key)) {request(root);}
            survey(root, wanted);
        }
    }
    wanted.sort((a, b) => Number(a.behind) - Number(b.behind) || a.node.level - b.node.level || a.distance - b.distance);
    for (const { node } of wanted.slice(0, Math.max(0, inFlight - waiting.size))) {request(node);}

    for (const patch of [...drawn, ...leaving]) {patch.mesh.visible = false;}
    const before = drawn;
    drawn = [];
    stats.holes = 0;
    for (const { roots } of trees) {for (const root of roots) {emit(root);}}
    crossFade(before);
    const compiling = new Set<Planet>();
    for (const patch of [...drawn, ...leaving])
    {
        const planet = bodyOf(patch.key);
        if (unready.has(planet))
        {
            const { x, y, z } = relative(planet, eye);
            const large = planet.radius >= ownGroundFrom * Math.hypot(x, y, z);
            if (!ready(patch.mesh, patch.ground.solid, large ? "now" : "soon")) {compiling.add(planet);}
            else if (large) {unready.delete(planet);}
        }
        patch.mesh.visible = true;
        if (!unready.has(planet)) {continue;}
        patch.mesh.material = plainGround();
        patch.mesh.visible = ready(patch.mesh, plainGround(), "first");
    }

    stats.patches = drawn.length + leaving.length;
    stats.triangles = stats.patches * patchTriangles;
    stats.peakPatches = Math.max(stats.peakPatches, stats.patches);
    stats.peakTriangles = Math.max(stats.peakTriangles, stats.triangles);
    stats.cached = patches.size;
    stats.waiting = waiting.size + compiling.size;
    evict();
}

/** Whether the last frame had ground to draw, its own or the stand-in. */
export function groundShown(): boolean
{
    return drawn.some(({ mesh }) => mesh.visible);
}

/** A copy of the planets' drawing numbers. */
export function planetStats(): PlanetStats
{
    return { ...stats };
}

/** Starts the peaks and build times afresh, for a measurement. */
export function resetPlanetStats(): void
{
    Object.assign(stats, { peakPatches: stats.patches, peakTriangles: stats.triangles, built: 0, meanBuildMs: 0, worstBuildMs: 0 });
}

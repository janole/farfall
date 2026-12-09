import { BufferAttribute, BufferGeometry, Frustum, Mesh, Sphere } from "three/webgpu";

import { groundMaterial } from "./ground.ts";
import { eye } from "./origin.ts";
import PlanetWorker from "./planet-worker.ts?worker&inline";
import type { QuadNode } from "./quadtree.ts";
import { beyondHorizon, makeRoots, nodeDistance, refine } from "./quadtree.ts";
import { scene, viewFrustum } from "./renderer.ts";
import type { Planet } from "./system.ts";
import { planets, relative } from "./system.ts";
import type { PatchData, PatchRequest } from "./terrain.ts";
import { patchIndices, patchTriangles } from "./terrain.ts";
import type { Body, WorldVec } from "./world.ts";
import { addBody, removeBody } from "./world.ts";

// The planets on screen: each one's quadtrees from src/quadtree.ts, drawn with patches the worker
// builds. Each frame every tree is refined for the camera, every node is tested against the
// horizon and the view, and the visible ones without a patch are requested, coarse levels first. A
// node is drawn in place of its children until all four of them can be drawn, so no hole opens
// while patches are on their way. Built patches stay cached for a while after they leave the screen.
// A far planet's trees never split, so it is drawn with its six root patches. The trees work
// relative to their planet's centre; the camera's offset from it is taken in 64 bits once a frame.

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
    waiting: number;
}

interface Patch {
    mesh: Mesh;
    body: Body;
    level: number;
    /** The last frame a node needed it. */
    used: number;
}

// How a node stands to the camera: hidden, near enough to the view to build ahead of a turn, or
// in view and drawn.
const hidden = 0, nearView = 1, inView = 2;
type Sight = typeof hidden | typeof nearView | typeof inView;

/** Requests kept in flight; enough to keep the worker busy, few enough that priorities stay fresh. */
const inFlight = 8;
/** Patches kept built; level 0 is never dropped, so there is always something to draw. */
const cacheLimit = 1500;
/** Requests also go out for patches this many of their distances outside the view, ahead of turns. */
const lookAhead = 0.5;

const worker = new PlanetWorker();
const indices = patchIndices();
const trees = planets.map(body => ({ body, roots: makeRoots(body.index, body.terrain) }));
const patches = new Map<string, Patch>();
const waiting = new Set<string>();
const arrived: PatchData[] = [];
const sight = new Map<QuadNode, Sight>();
/** The camera relative to the centre of the planet being surveyed. */
let localEye: WorldVec = { x: 0, y: 0, z: 0 };
const coverable = new Set<QuadNode>();
const frustum = new Frustum();
const sphere = new Sphere();
let frame = 0;
let drawn: Patch[] = [];
const stats: PlanetStats = { patches: 0, triangles: 0, holes: 0, peakPatches: 0, peakTriangles: 0, built: 0, meanBuildMs: 0, worstBuildMs: 0, cached: 0, waiting: 0 };

worker.addEventListener("message", (event: MessageEvent<PatchData>) =>
{
    arrived.push(event.data);
});

interface Wanted {
    node: QuadNode;
    distance: number;
}

function request(node: QuadNode): void
{
    const message: PatchRequest = { key: node.key, body: node.body, face: node.face, level: node.level, x: node.x, y: node.y };
    worker.postMessage(message);
    waiting.add(node.key);
}

function level(key: string): number
{
    return Number(key.split("/")[2]);
}

function bodyOf(key: string): Planet
{
    return planets[Number(key.split("/")[0])] ?? planets[0] as Planet;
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
    geometry.setAttribute("normal", new BufferAttribute(data.normals, 3));
    geometry.setAttribute("color", new BufferAttribute(data.colours, 3));
    geometry.setAttribute("detail", new BufferAttribute(data.details, 3));
    geometry.setAttribute("water", new BufferAttribute(data.water, 1));
    geometry.setIndex(new BufferAttribute(indices, 1));
    const mesh = new Mesh(geometry, groundMaterial);
    // The quadtree culls against the view; three.js needn't test again.
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
    const centre = bodyOf(data.key).position;
    const [x, y, z] = [centre.x + data.origin[0], centre.y + data.origin[1], centre.z + data.origin[2]];
    patches.set(data.key, { mesh, body: addBody(mesh, { x, y, z }), level: level(data.key), used: frame });
}

function drop(key: string, patch: Patch): void
{
    scene.remove(patch.mesh);
    removeBody(patch.body);
    patch.mesh.geometry.dispose();
    patches.delete(key);
}

// Behind the horizon of the lowest ground, or outside the view.
function look(node: QuadNode): Sight
{
    if (beyondHorizon(node, localEye)) {return hidden;}
    const { centre, radius } = node;
    sphere.center.set(centre.x - localEye.x, centre.y - localEye.y, centre.z - localEye.z);
    sphere.radius = radius;
    if (frustum.intersectsSphere(sphere)) {return inView;}
    sphere.radius = radius + lookAhead * sphere.center.length();
    return frustum.intersectsSphere(sphere) ? nearView : hidden;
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
    else if (!waiting.has(node.key)) {wanted.push({ node, distance: nodeDistance(node, localEye) });}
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
    wanted.sort((a, b) => a.node.level - b.node.level || a.distance - b.distance);
    for (const { node } of wanted.slice(0, Math.max(0, inFlight - waiting.size))) {request(node);}

    for (const patch of drawn) {patch.mesh.visible = false;}
    drawn = [];
    stats.holes = 0;
    for (const { roots } of trees) {for (const root of roots) {emit(root);}}
    for (const patch of drawn) {patch.mesh.visible = true;}

    stats.patches = drawn.length;
    stats.triangles = drawn.length * patchTriangles;
    stats.peakPatches = Math.max(stats.peakPatches, stats.patches);
    stats.peakTriangles = Math.max(stats.peakTriangles, stats.triangles);
    stats.cached = patches.size;
    stats.waiting = waiting.size;
    evict();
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

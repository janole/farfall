import { BufferGeometry, Frustum, Mesh, Vector3 } from "three/webgpu";

import { features } from "../features.ts";
import { referenceBody } from "../flight.ts";
import { onTile, requestTile } from "../ground-worker.ts";
import { eye } from "../origin.ts";
import type { Backend } from "../renderer.ts";
import { scene, viewFrustum } from "../renderer.ts";
import { shadowLayer, updateShadows } from "../shadows.ts";
import type { Planet } from "../system.ts";
import { groundHeight, relative, sun } from "../system.ts";
import type { WorldVec } from "../world.ts";
import { setSurroundings } from "./look.ts";
import { makeCpuPicker } from "./pick-cpu.ts";
import { makeGpuPicker } from "./pick-gpu.ts";
import type { Picker } from "./picker.ts";
import type { Way } from "./rings.ts";
import { castsWithin, farthest, lists, pageCount, ways } from "./rings.ts";
import { makeRockLook } from "./rock-look.ts";
import type { TileData, TileRequest } from "./tiles.ts";
import { layers, tilesNear } from "./tiles.ts";
import { makeTreeLook } from "./tree-look.ts";
import { makeUndergrowthLook } from "./undergrowth-look.ts";

// What lies about on the planet nearest the camera, the `scatter` feature. Tiles of objects
// (src/scatter/tiles.ts) are asked for round the camera, each size class out to where its largest
// are too small to see, and kept in pages of one store. Each frame every page gets its place in the
// scene, taken in 64 bits, and the backend's picker (src/scatter/picker.ts) works out which objects
// to draw and how. The objects are drawn from the scene's origin by one mesh per way and shape.

/** What the scatter has loaded, for the checks. */
export interface ScatterStats {
    /** Objects and tiles loaded, and tiles still to come. */
    objects: number;
    tiles: number;
    waiting: number;
    /** The worker's mean and worst time per tile in milliseconds. */
    meanBuildMs: number;
    worstBuildMs: number;
    /** Objects each way of drawing took in the last frame. */
    drawn: Record<Way, number>;
    /** The same by layer, in the order of src/scatter/tiles.ts. */
    byLayer: Record<Way, number>[];
    /** Their triangles, the shadows' counted once. */
    triangles: number;
}

/** Tiles asked for at a time: few, as the ground's patches wait for the same worker. */
const inFlight = 4;
/** The tiles wanted are worked out again once the camera has moved this far, in metres. */
const surveyStep = 40;
/** Tiles are kept until they are this much further away than where they are asked for. */
const keepTo = 1.15;
/** Frames a tile's objects take to grow in once it has come. */
const growFrames = 40;

interface Tile {
    page: number;
    body: Planet;
    origin: WorldVec;
    count: number;
    /** The frame it came. */
    since: number;
}

const tiles = new Map<string, Tile>();
const waiting = new Set<string>();
const arrived: TileData[] = [];
let wanted: TileRequest[] = [];
const freePages = Array.from({ length: pageCount }, (_, n) => pageCount - 1 - n);
const pages = new Float32Array(pageCount * 4);
const reach = new Float32Array(pageCount);
const frustum = new Frustum();
const [up, sunwards] = [new Vector3(), new Vector3()];
const built = { count: 0, mean: 0, worst: 0 };
let picker: Picker | null = null;
let frame = 0;
let surveyed: { body: Planet; at: WorldVec } | null = null;
let shown = true;
const meshes: Mesh[] = [];
const listTriangles: number[] = [];

/** Makes what draws the scatter; call once the renderer has started. */
export function startScatter(backend: Backend): void
{
    if (!features.scatter) {return;}
    const pick = backend === "webgpu" ? makeGpuPicker() : makeCpuPicker();
    const looks = [makeRockLook, makeTreeLook, makeUndergrowthLook].slice(0, layers.length).map(make => make());
    lists.forEach((list, n) =>
    {
        const look = looks[list.layer];
        if (!look) {return;}
        const { geometry, material, shaded } = look.draw(pick.objects(list), list.way, list.shape);
        // Each list has a geometry of its own, over the shape's own vertices, as its draw arguments hang on it.
        const own = new BufferGeometry();
        own.setIndex(geometry.index);
        for (const [name, buffer] of Object.entries(geometry.attributes)) {own.setAttribute(name, buffer);}
        const mesh = new Mesh(pick.instanced(own, n), material);
        mesh.frustumCulled = false;
        mesh.receiveShadow = features.groundShadows && shaded;
        mesh.castShadow = list.way === "cast";
        if (mesh.castShadow) {mesh.layers.set(shadowLayer);}
        listTriangles.push((geometry.index?.count ?? 0) / 3);
        meshes.push(mesh);
        scene.add(mesh);
    });
    picker = pick;
    onTile(tile => { arrived.push(tile); });
}

function drop(key: string, { page }: Tile): void
{
    tiles.delete(key);
    pages.fill(0, page * 4, page * 4 + 4);
    freePages.push(page);
    freePages.sort((a, b) => b - a);
}

function store(into: Picker, data: TileData): void
{
    waiting.delete(data.key);
    built.mean = (built.mean * built.count + data.milliseconds) / ++built.count;
    built.worst = Math.max(built.worst, data.milliseconds);
    // The camera may have left since; then it is asked for again when it is needed.
    const body = surveyed?.body;
    if (!body || !data.key.startsWith(`${String(body.index)}/`) || !wanted.some(({ key }) => key === data.key)) {return;}
    // With every page taken, one that is only kept makes room.
    if (freePages.length === 0)
    {
        const needed = new Set(wanted.map(({ key }) => key));
        for (const [key, tile] of tiles) {if (tile.page >= 0 && !needed.has(key)) {drop(key, tile); break;}}
    }
    // An empty tile needs no page, but has to be known to be so.
    const page = data.count > 0 ? freePages.pop() : -1;
    if (page === undefined) {return;}
    const [x, y, z] = data.origin;
    tiles.set(data.key, { page, body, origin: { x, y, z }, count: data.count, since: frame });
    if (page < 0) {return;}
    reach[page] = data.radius;
    into.load(page, data.objects);
}

// Which tiles the camera's place calls for, and which are now too far away.
function survey(body: Planet): void
{
    const at = relative(body, eye);
    if (surveyed?.body === body && Math.hypot(at.x - surveyed.at.x, at.y - surveyed.at.y, at.z - surveyed.at.z) < surveyStep) {return;}
    surveyed = { body, at };
    const away = Math.hypot(at.x, at.y, at.z);
    const below: [number, number, number] = [at.x / away, at.y / away, at.z / away];
    const height = Math.max(0, away - body.radius - groundHeight(body, eye));
    const near = (share: number): TileRequest[][] => layers.flatMap((layer, l) => layer.classes.map(({ radius }, size) =>
    {
        const seen = Math.min(farthest, radius[1] * layer.rings.card);
        return height < seen ? tilesNear(body.radius, body.index, l, size, below, Math.sqrt(seen * seen - height * height) * share) : [];
    }));
    // Every size class comes in from near to far at the same time.
    wanted = near(1).flatMap(list => list.map((tile, n) => ({ tile, turn: n / list.length }))).sort((a, b) => a.turn - b.turn).map(({ tile }) => tile);
    const kept = new Set(near(keepTo).flat().map(({ key }) => key));
    for (const [key, tile] of tiles) {if (!kept.has(key)) {forget(key, tile);}}
}

function forget(key: string, tile: Tile): void
{
    if (tile.page < 0) {tiles.delete(key);}
    else {drop(key, tile);}
}

/** Loads what lies about near the camera and picks what to draw of it; call once per frame after the camera is placed. */
export function updateScatter(): void
{
    if (!picker) {return;}
    frame++;
    const body = referenceBody();
    survey(body);
    for (const data of arrived.splice(0)) {store(picker, data);}
    for (const tile of wanted)
    {
        if (waiting.size >= inFlight) {break;}
        if (tiles.has(tile.key) || waiting.has(tile.key)) {continue;}
        waiting.add(tile.key);
        requestTile(tile);
    }

    const at = relative(body, eye);
    let used = 0;
    let nearest = Infinity;
    for (const { page, origin, since } of tiles.values())
    {
        if (page < 0) {continue;}
        const [x, y, z] = [origin.x - at.x, origin.y - at.y, origin.z - at.z];
        pages.set([x, y, z, shown ? Math.min(1, (frame - since + 1) / growFrames) : 0], page * 4);
        used = Math.max(used, page + 1);
        nearest = Math.min(nearest, Math.hypot(x, y, z) - (reach[page] ?? 0));
    }
    const light = relative(body, sun.position);
    up.set(at.x, at.y, at.z).normalize();
    setSurroundings(body.terrain.kind, up, sunwards.set(light.x, light.y, light.z).normalize());
    const shadows = features.groundShadows && shown && nearest < castsWithin;
    updateShadows(shadows);
    picker.pick({ pages, used, frustum: viewFrustum(frustum), reach, shadows });
    for (const mesh of meshes) {mesh.visible = shown && used > 0;}
}

/** Shows or hides everything scattered, for comparing frame times. */
export function setScatter(on: boolean): void
{
    shown = on;
}

/** What is loaded and what the last frame drew. */
export async function scatterStats(): Promise<ScatterStats>
{
    const counts = await picker?.counts() ?? [];
    const took = (layer?: number): Record<Way, number> => Object.fromEntries(ways.map(way => [way, lists.reduce((sum, list, n) =>
        sum + (list.way === way && list.layer === (layer ?? list.layer) ? counts[n] ?? 0 : 0), 0)])) as Record<Way, number>;
    return {
        objects: [...tiles.values()].reduce((sum, { count }) => sum + count, 0),
        tiles: tiles.size,
        waiting: picker ? wanted.filter(({ key }) => !tiles.has(key)).length : 0,
        meanBuildMs: built.mean,
        worstBuildMs: built.worst,
        drawn: took(),
        byLayer: layers.map((_, layer) => took(layer)),
        triangles: counts.reduce((sum, count, n) => sum + count * (listTriangles[n] ?? 0), 0),
    };
}

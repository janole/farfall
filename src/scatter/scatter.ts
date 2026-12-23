import type { Material } from "three/webgpu";
import { BufferAttribute, BufferGeometry, Frustum, Mesh, Vector3 } from "three/webgpu";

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
import { bakeAtlas } from "./cards.ts";
import { makeCardLook, makeCastLook, makeMeshLook, setSurroundings } from "./look.ts";
import { makeCpuPicker } from "./pick-cpu.ts";
import { makeGpuPicker } from "./pick-gpu.ts";
import type { Picker } from "./picker.ts";
import type { DrawList, Way } from "./rings.ts";
import { casts, farthest, lists, pageCount, ringEnds, ways } from "./rings.ts";
import { rockShapes } from "./rock-shapes.ts";
import type { TileData, TileRequest } from "./tiles.ts";
import { layers, tilesNear } from "./tiles.ts";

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
    /** Their triangles, the shadows' counted once. */
    triangles: number;
}

/** Tiles asked for at a time: few, as the ground's patches wait for the same worker. */
const inFlight = 2;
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

function makeSquare(): BufferGeometry
{
    const corners = [-1, -1, 1, -1, -1, 1, 1, 1];
    const square = new BufferGeometry();
    // The place is worked out from the corner; three.js wants a position to count vertices by.
    square.setAttribute("position", new BufferAttribute(new Float32Array(12), 3));
    square.setAttribute("normal", new BufferAttribute(new Float32Array(12), 3));
    square.setAttribute("corner", new BufferAttribute(new Float32Array(corners), 2));
    square.setIndex([0, 1, 2, 2, 1, 3]);
    return square;
}

/** Makes what draws the scatter; call once the renderer has started. */
export function startScatter(backend: Backend): void
{
    if (!features.scatter) {return;}
    const pick = backend === "webgpu" ? makeGpuPicker() : makeCpuPicker();
    const shapes = rockShapes();
    const atlas = bakeAtlas(shapes.map(({ near }) => near));
    const square = makeSquare();
    const drawnAs = (list: DrawList): { geometry: BufferGeometry; material: Material } =>
    {
        const objects = pick.objects(list);
        const shape = shapes[list.shape ?? -1];
        if (!shape) {return { geometry: square, material: makeCardLook(objects, atlas) };}
        if (list.way === "cast") {return { geometry: shape.mid, material: makeCastLook(objects) };}
        const ring = list.way === "near" ? "near" : "mid";
        return { geometry: shape[ring], material: makeMeshLook(objects, ring) };
    };
    lists.forEach((list, n) =>
    {
        const { geometry, material } = drawnAs(list);
        // Each list has a geometry of its own, over the shape's own vertices, as its draw arguments hang on it.
        const own = new BufferGeometry();
        own.setIndex(geometry.index);
        for (const [name, buffer] of Object.entries(geometry.attributes)) {own.setAttribute(name, buffer);}
        const mesh = new Mesh(pick.instanced(own, n), material);
        mesh.frustumCulled = false;
        mesh.receiveShadow = features.groundShadows && (list.way === "near" || list.way === "mid");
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
    const near = (share: number): TileRequest[] => layers.flatMap((layer, l) => layer.classes.flatMap(({ radius }, size) =>
    {
        const seen = Math.min(farthest, radius[1] * ringEnds.card);
        return height < seen ? tilesNear(body.radius, body.index, l, size, below, Math.sqrt(seen * seen - height * height) * share) : [];
    }));
    wanted = near(1);
    const kept = new Set(near(keepTo).map(({ key }) => key));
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
    const shadows = features.groundShadows && shown && nearest < casts.within;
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
    const drawn = Object.fromEntries(ways.map(way => [way, lists.reduce((sum, list, n) => sum + (list.way === way ? counts[n] ?? 0 : 0), 0)])) as Record<Way, number>;
    return {
        objects: [...tiles.values()].reduce((sum, { count }) => sum + count, 0),
        tiles: tiles.size,
        waiting: picker ? wanted.filter(({ key }) => !tiles.has(key)).length : 0,
        meanBuildMs: built.mean,
        worstBuildMs: built.worst,
        drawn,
        triangles: counts.reduce((sum, count, n) => sum + count * (listTriangles[n] ?? 0), 0),
    };
}

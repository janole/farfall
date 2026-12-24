import { BufferGeometry, Frustum, Mesh } from "three/webgpu";

import { features } from "../features.ts";
import { referenceBody } from "../flight.ts";
import { onTile, requestTile } from "../ground-worker.ts";
import { eye } from "../origin.ts";
import type { Backend } from "../renderer.ts";
import { scene, viewFrustum } from "../renderer.ts";
import { askForShadows, shadowLayer } from "../shadows.ts";
import { groundHeight, relative } from "../system.ts";
import { setStone } from "./look.ts";
import { makeCpuPicker } from "./pick-cpu.ts";
import { makeGpuPicker } from "./pick-gpu.ts";
import type { Picker } from "./picker.ts";
import type { Way } from "./rings.ts";
import { castsWithin, lists, pageCount, ways } from "./rings.ts";
import { makeRockLook } from "./rock-look.ts";
import { makeTileStore } from "./tile-store.ts";
import type { TileData } from "./tiles.ts";
import { layers } from "./tiles.ts";
import { makeTreeLook } from "./tree-look.ts";
import { makeUndergrowthLook } from "./undergrowth-look.ts";

// What lies about on the planet nearest the camera, the `scatter` feature. Tiles of objects
// (src/scatter/tiles.ts) are asked for round the camera, each size class out to where its largest
// are too small to see, and kept in pages of one store (src/scatter/tile-store.ts). Each frame every page gets its place in the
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

/** Frames a tile's objects take to grow in once it has come. */
const growFrames = 40;

const store = makeTileStore(pageCount);
const arrived: TileData[] = [];
const pages = new Float32Array(pageCount * 4);
const reach = new Float32Array(pageCount);
const frustum = new Frustum();
const built = { count: 0, mean: 0, worst: 0 };
let picker: Picker | null = null;
let frame = 0;
let shown = true;
const meshes: Mesh[] = [];
/** Meshes that have been drawn; each is once even without objects, so its shader is compiled at the start and not in flight. */
const compiled = new Set<Mesh>();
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

function load(into: Picker, data: TileData): void
{
    built.mean = (built.mean * built.count + data.milliseconds) / ++built.count;
    built.worst = Math.max(built.worst, data.milliseconds);
    const page = store.take(data, frame);
    if (page === null) {return;}
    reach[page] = data.radius;
    into.load(page, data.objects);
}

function showMeshes(from: Picker, any: boolean, shadows: boolean): void
{
    for (const [list, mesh] of meshes.entries())
    {
        mesh.visible = any && (!compiled.has(mesh) || from.mayDraw(list));
        if (mesh.visible && (shadows || !mesh.castShadow)) {compiled.add(mesh);}
    }
}

/** Loads what lies about near the camera and picks what to draw of it; call once per frame after the camera is placed. */
export function updateScatter(): void
{
    if (!picker) {return;}
    frame++;
    const body = referenceBody();
    const at = relative(body, eye);
    store.survey(body, at, () => Math.hypot(at.x, at.y, at.z) - body.radius - groundHeight(body, eye));
    for (const data of arrived.splice(0)) {load(picker, data);}
    for (const tile of store.ask()) {requestTile(tile);}

    pages.fill(0);
    let used = 0;
    let nearest = Infinity;
    for (const { page, origin, since } of store.tiles.values())
    {
        if (page === null) {continue;}
        const [x, y, z] = [origin.x - at.x, origin.y - at.y, origin.z - at.z];
        pages.set([x, y, z, shown ? Math.min(1, (frame - since + 1) / growFrames) : 0], page * 4);
        used = Math.max(used, page + 1);
        nearest = Math.min(nearest, Math.hypot(x, y, z) - (reach[page] ?? 0));
    }
    setStone(body.terrain.kind);
    const shadows = features.groundShadows && shown && nearest < castsWithin;
    if (shadows) {askForShadows();}
    picker.pick({ pages, used, frustum: viewFrustum(frustum), reach, shadows });
    showMeshes(picker, shown && used > 0, shadows);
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
        objects: [...store.tiles.values()].reduce((sum, { count }) => sum + count, 0),
        tiles: store.tiles.size,
        waiting: picker ? store.missing() : 0,
        meanBuildMs: built.mean,
        worstBuildMs: built.worst,
        drawn: took(),
        byLayer: layers.map((_, layer) => took(layer)),
        triangles: counts.reduce((sum, count, n) => sum + count * (listTriangles[n] ?? 0), 0),
    };
}

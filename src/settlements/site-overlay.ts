import { attribute, cameraProjectionMatrix, cameraViewMatrix, float, modelWorldMatrix, renderGroup, screenSize, smoothstep, uniform, varying, vec4 } from "three/tsl";
import { BufferAttribute, BufferGeometry, Color, Mesh, MeshBasicNodeMaterial } from "three/webgpu";

import { features } from "../features.ts";
import { referenceBody } from "../flight.ts";
import { eye } from "../origin.ts";
import type { Role } from "../palette.ts";
import { color } from "../palette.ts";
import { canvas, scene } from "../renderer.ts";
import type { Planet } from "../system.ts";
import { relative } from "../system.ts";
import type { Body, WorldVec } from "../world.ts";
import { addBody, removeBody } from "../world.ts";
import type { SiteAnswer, SiteQuery } from "./site-worker.ts";
import SiteWorker from "./site-worker.ts?worker";
import type { Site, SiteKind } from "./sites.ts";
import { isWorks, smallestAfar } from "./sites.ts";

// A debug view of the site map: a dot per site on the reference body, coloured and sized by kind.
// The cities, towns and outposts of the whole planet show from anywhere, the hamlets, farms and works only
// round the camera once it is low. `window.farfall.setSites` turns it on; until then it costs
// nothing, not even its worker.

/** What the overlay shows, for the checks. */
export interface SiteStats {
    /** The body the dots are on, or null while the overlay is off. */
    body: string | null;
    /** How many sites of each kind have a dot. */
    counts: Partial<Record<SiteKind, number>>;
    /** Queries still being answered. */
    waiting: number;
    /** How long the worker took for the whole planet's big sites and for the last small ones. */
    planetMs: number;
    nearMs: number;
}

/** A dot's colour and width in CSS pixels. */
const looks: Record<SiteKind, { role: Role; width: number }> = {
    city: { role: "siteCity", width: 13 },
    town: { role: "siteTown", width: 6 },
    outpost: { role: "siteOutpost", width: 7 },
    hamlet: { role: "siteHamlet", width: 5 },
    farm: { role: "siteFarm", width: 4 },
    plant: { role: "siteWorks", width: 6 },
    mine: { role: "siteWorks", width: 6 },
    geothermal: { role: "siteWorks", width: 6 },
};
/** Small places show within this distance of the camera's ground point, in metres, once it is no higher than that. */
const nearDistance = 100_000;
/** They are asked for again once the camera has moved this far along the ground, in metres. */
const nearStep = 20_000;

const pixelRatio = uniform(1).setGroup(renderGroup);

// Quads of a fixed size on screen, drawn a hundredth nearer than they are so the ground they stand
// on doesn't cut them in half.
function makeDots(): MeshBasicNodeMaterial
{
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
    const corner = attribute("corner", "vec2");
    const at = cameraProjectionMatrix.mul(cameraViewMatrix).mul(modelWorldMatrix).mul(vec4(attribute("position", "vec3"), 1)).toVar();
    const offset = corner.mul(attribute("width", "float")).mul(pixelRatio).div(screenSize);
    material.vertexNode = vec4(at.xy.add(offset.mul(at.w)), at.z.mul(1.01), at.w);
    const across = varying(corner).length();
    material.colorNode = vec4(varying(attribute("tint", "vec3")), float(1).sub(smoothstep(0.75, 1, across)));
    return material;
}

/** One mesh of dots standing on a body. */
interface Dots {
    mesh: Mesh;
    body: Body;
}

let material: MeshBasicNodeMaterial | null = null;
let worker: Worker | null = null;
let shown = false;
let body: Planet | null = null;
/** Where the small places were last asked for, relative to the body's centre. */
let nearAt: WorldVec | null = null;
let nextQuery = 0;
/** The latest query for each set of sites; answers to older ones are dropped. */
const asked = { planet: -1, near: -1 };
const dots: { planet: Dots | null; near: Dots | null } = { planet: null, near: null };
const found: { planet: Site[]; near: Site[] } = { planet: [], near: [] };
const took = { planet: 0, near: 0 };
type Layer = keyof typeof asked;

function clear(layer: Layer): void
{
    const old = dots[layer];
    if (old)
    {
        scene.remove(old.mesh);
        removeBody(old.body);
        old.mesh.geometry.dispose();
    }
    dots[layer] = null;
    found[layer] = [];
    asked[layer] = -1;
}

function show(layer: Layer, planet: Planet, sites: Site[]): void
{
    clear(layer);
    found[layer] = sites;
    if (sites.length === 0) {return;}
    const position = new Float32Array(sites.length * 12);
    const tint = new Float32Array(sites.length * 12);
    const corner = new Float32Array(sites.length * 8);
    const width = new Float32Array(sites.length * 4);
    const indices = new Uint32Array(sites.length * 6);
    sites.forEach(({ centre, kind }, n) =>
    {
        const { r, g, b } = new Color(color(looks[kind].role));
        for (let c = 0; c < 4; c++)
        {
            position.set([centre.x, centre.y, centre.z], n * 12 + c * 3);
            tint.set([r, g, b], n * 12 + c * 3);
        }
        corner.set([-1, -1, 1, -1, -1, 1, 1, 1], n * 8);
        width.fill(looks[kind].width, n * 4, n * 4 + 4);
        indices.set([0, 1, 2, 2, 1, 3].map(k => k + n * 4), n * 6);
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(position, 3));
    geometry.setAttribute("tint", new BufferAttribute(tint, 3));
    geometry.setAttribute("corner", new BufferAttribute(corner, 2));
    geometry.setAttribute("width", new BufferAttribute(width, 1));
    geometry.setIndex(new BufferAttribute(indices, 1));
    material ??= makeDots();
    const mesh = Object.assign(new Mesh(geometry, material), { frustumCulled: false, renderOrder: 4 });
    scene.add(mesh);
    dots[layer] = { mesh, body: addBody(mesh, planet.position) };
}

function startWorker(): Worker
{
    const started = new SiteWorker({ name: location.search });
    started.addEventListener("message", (event: MessageEvent<SiteAnswer>) =>
    {
        const { id, sites, milliseconds } = event.data;
        const layer = id === asked.planet ? "planet" : id === asked.near ? "near" : null;
        if (!layer || !body) {return;}
        took[layer] = milliseconds;
        show(layer, body, layer === "near" ? sites.filter(({ kind }) => kind === "hamlet" || kind === "farm" || isWorks(kind)) : sites);
    });
    return started;
}

function ask(layer: Layer, query: Omit<SiteQuery, "id">): void
{
    worker ??= startWorker();
    asked[layer] = nextQuery++;
    worker.postMessage({ ...query, id: asked[layer] } satisfies SiteQuery);
}

/** Turns the overlay on or off; it stays off without the `settlements` feature. */
export function setSites(on: boolean): void
{
    shown = on && features.settlements;
    body = null;
    nearAt = null;
    clear("planet");
    clear("near");
}

/** Asks for the sites the camera's place calls for; call once per frame before bodies are placed. */
export function updateSites(): void
{
    if (!shown) {return;}
    pixelRatio.value = canvas.width / Math.max(canvas.clientWidth, 1);
    if (body !== referenceBody())
    {
        setSites(true);
        body = referenceBody();
        ask("planet", { body: body.index, position: { x: 0, y: 1, z: 0 }, distance: Math.PI * body.radius, smallest: smallestAfar(body.terrain.kind) });
    }
    const at = relative(body, eye);
    const distance = Math.hypot(at.x, at.y, at.z);
    if (distance - body.radius > nearDistance)
    {
        if (nearAt) {clear("near");}
        nearAt = null;
        return;
    }
    if (nearAt && Math.hypot(at.x - nearAt.x, at.y - nearAt.y, at.z - nearAt.z) < nearStep) {return;}
    nearAt = at;
    ask("near", { body: body.index, position: at, distance: nearDistance });
}

/** What the overlay shows now. */
export function siteStats(): SiteStats
{
    const counts: SiteStats["counts"] = {};
    for (const { kind } of [...found.planet, ...found.near]) {counts[kind] = (counts[kind] ?? 0) + 1;}
    const waiting = (["planet", "near"] as const).filter(layer => asked[layer] >= 0).length;
    return { body: body?.name ?? null, counts, waiting, planetMs: took.planet, nearMs: took.near };
}

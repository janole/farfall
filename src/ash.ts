import { renderGroup, uniform } from "three/tsl";
import type { Material } from "three/webgpu";
import { Mesh, Sphere, Vector3 } from "three/webgpu";

import { features } from "./features.ts";
import { referenceBody } from "./flight.ts";
import { makePlumeGeometry, makePlumeMaterials, plumeReach } from "./industry/plumes.ts";
import type { WorksPlume } from "./industry/works.ts";
import { eye } from "./origin.ts";
import { scene } from "./renderer.ts";
import { tangents } from "./settlements/habitability.ts";
import type { Planet } from "./system.ts";
import { relative } from "./system.ts";
import type { Terrain } from "./terrain.ts";
import { random, riftAt, surfaceAt } from "./terrain.ts";
import { ready } from "./warm-up.ts";
import type { Body } from "./world.ts";
import { addBody, removeBody } from "./world.ts";

// The columns of ash over the volcanic world's lava, part of the `outerWorlds` feature: the works'
// smoke (src/industry/plumes.ts), kilometres tall. Vents follow from the planet's seed: spots spread
// evenly over it, each moved to the nearest deep lava, or left out where there is none. Only those
// near the camera are looked for, one a frame, and drawn.

/** Spots looked at over the whole planet, how far from one its vent may be and how far off its column is drawn, in metres. */
const spots = 480;
const searched = 18_000;
const drawnWithin = 330_000;
/** Places looked at round a spot. */
const probes = 60;
/** How fast the ash rises, in metres per second. */
const ashSpeed = 55;

interface Vent {
    planet: Planet;
    mesh: Mesh;
    body: Body;
    up: Vector3;
}

/** What is known of the volcanic planet's spots so far: null has no vent. */
const vents = new Map<number, Vent | null>();
let material: Material | null = null;

const above = new Vector3(0, 1, 0);

function ashMaterial(): Material
{
    // Far columns stand by their own up, not the camera's.
    const up = uniform(above).setGroup(renderGroup).onObjectUpdate(({ object }) => (object?.userData as { up?: Vector3 } | undefined)?.up ?? above);
    return makePlumeMaterials({ speed: ashSpeed, smoke: "ash", lamp: "lavaBright", thick: 0.92, ember: 3, pale: 0, up }).seen;
}

// The direction of a spot: a spiral from pole to pole spreads them evenly.
function spotAt(n: number): [number, number, number]
{
    const y = 1 - 2 * (n + 0.5) / spots;
    const out = Math.sqrt(1 - y * y);
    const turn = n * Math.PI * (3 - Math.sqrt(5));
    return [out * Math.cos(turn), y, out * Math.sin(turn)];
}

function findVent(terrain: Terrain, n: number): { at: [number, number, number]; plume: WorksPlume } | null
{
    const next = random(terrain.seed + n);
    const from = spotAt(n);
    const [east, north] = tangents(from);
    for (let k = 0; k < probes; k++)
    {
        const [turn, out] = [2 * Math.PI * next(), Math.sqrt(next()) * searched / terrain.radius];
        const moved = from.map((c, i) => c + out * (Math.cos(turn) * (east[i] ?? 0) + Math.sin(turn) * (north[i] ?? 0)));
        const length = Math.hypot(...moved);
        const at = moved.map(c => c / length) as [number, number, number];
        if (riftAt(terrain, ...at) > 0.95)
        {
            const size = next();
            return { at, plume: { at: [0, 0, 0], kind: "smoke", radius: 260 + 440 * size, rise: 5500 + 6500 * size } };
        }
    }
    return null;
}

function makeVent(planet: Planet, n: number): Vent | null
{
    const { terrain, position } = planet;
    const found = findVent(terrain, n);
    if (!found) {return null;}
    const { at: [x, y, z], plume } = found;
    const r = terrain.radius + surfaceAt(terrain, x, y, z, terrain.finestSpacing).height;
    const geometry = makePlumeGeometry([plume]);
    geometry.boundingSphere = new Sphere(new Vector3(), plumeReach(plume));
    material ??= ashMaterial();
    const mesh = new Mesh(geometry, material);
    const up = new Vector3(x, y, z);
    mesh.userData = { up };
    mesh.renderOrder = 3;
    mesh.visible = false;
    scene.add(mesh);
    return { planet, mesh, up, body: addBody(mesh, { x: position.x + x * r, y: position.y + y * r, z: position.z + z * r }) };
}

function clear(): void
{
    for (const vent of vents.values())
    {
        if (!vent) {continue;}
        scene.remove(vent.mesh);
        removeBody(vent.body);
        vent.mesh.geometry.dispose();
    }
    vents.clear();
}

/** Shows the columns of ash near the camera on a volcanic planet; call once per frame after the camera is placed. */
export function updateAsh(): void
{
    const planet = referenceBody();
    const { x, y, z } = relative(planet, eye);
    const r = Math.hypot(x, y, z);
    const height = r - planet.radius;
    if (!features.outerWorlds || planet.terrain.kind !== "volcanic" || height > drawnWithin)
    {
        if (vents.size > 0) {clear();}
        return;
    }
    let missing = -1;
    let nearest = Infinity;
    for (let n = 0; n < spots; n++)
    {
        const [a, b, c] = spotAt(n);
        const away = Math.hypot(x - a * planet.radius, y - b * planet.radius, z - c * planet.radius);
        const vent = vents.get(n);
        if (vent) {vent.mesh.visible = away < drawnWithin && ready(vent.mesh);}
        else if (vent === undefined && away < Math.min(drawnWithin, nearest)) {[missing, nearest] = [n, away];}
    }
    if (missing >= 0) {vents.set(missing, makeVent(planet, missing));}
}

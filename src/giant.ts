import { abs, clamp, cross, dot, float, floor, Fn, fract, fwidth, length, max, min, mix, normalize, positionLocal, renderGroup, smoothstep, sqrt, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { DoubleSide, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicNodeMaterial, MeshLambertNodeMaterial, Quaternion, RingGeometry, SphereGeometry, Vector3 } from "three/webgpu";

import { features } from "./features.ts";
import { tone } from "./ground-colour.ts";
import { eye } from "./origin.ts";
import { color } from "./palette.ts";
import { valueNoise } from "./pixel-noise.ts";
import { scene } from "./renderer.ts";
import { giant, relative, rings, sun } from "./system.ts";
import { random, smoothstep as smooth } from "./terrain.ts";
import { ready } from "./warm-up.ts";
import { addBody } from "./world.ts";

// The ringed gas giant, the `outerWorlds` feature's. It has no ground and no quadtree: a sphere
// shaded as banded cloud, and a flat disc for the rings, both in TSL and lit here rather than by the
// scene's lights, as the rings' shadow lies on the clouds and the planet's on the rings. The maths
// runs in the planet's own frame, its spin axis along y, in units of the radius of its clouds.
//
// Bands. A one-dimensional noise over the latitude picks each band's colour. The latitude is first
// bent by noise stretched along the bands, octave by octave, each looked up where the last one has
// carried it, so the bands' edges curl as they do where winds shear past each other. A few oval
// storms push the bands aside.
//
// Rings. Their density is a fixed profile times noise over the distance from the middle. Within a
// few kilometres the sheet thins out and blocks of ice take its place: a cube of them that repeats,
// so that wherever the ship flies along the rings it is among them. They are only seen, not hit.
//
// The ship can't reach the clouds: its floor (src/system.ts) is the giant's radius, well above them.

type Vec3 = Node<"vec3">;
type Float = Node<"float">;

/** The clouds' radius as a share of the body's; the rest is out of the ship's reach. */
const cloudShare = 0.985;
const cloudRadius = giant.radius * cloudShare;

/** The camera and the way to the sun, in the giant's own frame. */
const eyeAt = uniform(new Vector3(0, 0, 3)).setGroup(renderGroup);
const toSun = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);

function hash(n: Float): Float
{
    const p = fract(n.mul(0.1031)).toVar();
    p.mulAssign(p.add(33.33));
    return fract(p.mul(p.add(p)));
}

// Smooth noise along a line, 0 to 1.
function lineNoise(x: Float): Float
{
    const cell = floor(x).toVar();
    const f = fract(x);
    return mix(hash(cell), hash(cell.add(1)), f.mul(f).mul(f.mul(-2).add(3)));
}

/** The rings from the inside out, with gaps between them: edges in the body's radii and how dense they are at each, 0 to 1. */
const ringBands = [
    { from: rings.inner, to: 1.52, dense: [0.08, 0.3] },
    { from: 1.52, to: 1.93, dense: [0.92, 0.92] },
    { from: 2.01, to: 2.205, dense: [0.66, 0.6] },
    { from: 2.217, to: 2.27, dense: [0.6, 0.6] },
    { from: 2.325, to: rings.outer, dense: [0.3, 0.3] },
] as const;

/** How thick the rings are at a distance from the middle, in the clouds' radii, 0 to 1; `pixel` is how much of it a pixel spans. */
function ringDensity(r: Float, pixel: Float): Float
{
    const at = r.mul(cloudShare).toVar();
    const soft = pixel.max(0.002).toVar();
    const between = (from: number, to: number): Float => smoothstep(soft.negate(), soft, at.sub(from)).mul(smoothstep(soft.negate(), soft, float(to).sub(at)));
    let bands: Float = float(0);
    for (const { from, to, dense } of ringBands) {bands = bands.add(between(from, to).mul(smoothstep(from, to, at).mul(dense[1] - dense[0]).add(dense[0])));}
    const grooves = float(1).toVar();
    for (const [frequency, depth] of [[14, 0.35], [47, 0.4], [160, 0.45], [610, 0.4], [2300, 0.35]] as const)
    {
        const shown = smoothstep(0.6, 0.2, pixel.mul(frequency));
        grooves.mulAssign(mix(float(1 - depth / 2), lineNoise(at.mul(frequency).add(frequency)).mul(depth).oneMinus(), shown));
    }
    return clamp(bands.mul(grooves).mul(1.25), 0, 1);
}

/** A storm: its middle on the unit sphere, its half axes along and across the bands, and which way it is tinted. */
const storms = [
    { at: [0.62, -0.36, 0.7], size: [0.2, 0.085], role: "giantRust", strength: 0.75 },
    { at: [-0.75, 0.42, 0.52], size: [0.09, 0.045], role: "giantWhite", strength: 0.8 },
    { at: [0.1, -0.55, -0.83], size: [0.1, 0.05], role: "giantWhite", strength: 0.7 },
] as const;

function clouds(): Vec3
{
    const up = positionLocal.normalize().toVar();
    const pixel = fwidth(up).length().toVar();
    const lat = up.y.toVar();
    const swirled = float(0).toVar();
    const tint = vec4(0).toVar();
    for (const { at, size, role, strength } of storms)
    {
        const middle = new Vector3(...at).normalize();
        const east = vec3(middle.z, 0, -middle.x).div(Math.hypot(middle.x, middle.z));
        const p = vec2(dot(up, east).div(size[0]), lat.sub(middle.y).div(size[1])).toVar();
        const facing = smoothstep(0, 0.3, dot(up, vec3(middle.x, middle.y, middle.z)));
        const away = length(p).toVar();
        // Outside, the bands part round it; inside it winds up on itself.
        swirled.addAssign(p.y.mul(size[1]).mul(smoothstep(2.2, 0.9, away)).mul(facing).mul(-0.8));
        const inside = smoothstep(1.1, 0.75, away).mul(facing).toVar();
        const wound = valueNoise(vec3(p.mul(2.2), away.mul(5)), 1024).value.mul(0.3).add(0.85);
        tint.assign(mix(tint, vec4(tone(role).mul(wound), strength), inside));
    }

    // Each octave is looked up where the broader ones have carried the point, along the bands more than across.
    const carried = up.toVar();
    const bent = float(0).toVar();
    const rough = float(0).toVar();
    for (const [frequency, amount] of [[3, 0.022], [8, 0.014], [21, 0.0075], [55, 0.0036], [150, 0.0016], [420, 0.0007], [1200, 0.0003]] as const)
    {
        const shown = smoothstep(0.7, 0.2, pixel.mul(frequency)).toVar();
        const { value, slope } = valueNoise(carried.mul(vec3(frequency, frequency * 2.6, frequency)).add(300 + frequency), 1024);
        bent.addAssign(value.mul(amount).mul(shown));
        rough.addAssign(value.mul(shown).mul(0.13));
        carried.addAssign(cross(up, slope).mul(shown.mul(0.42 / frequency)));
    }
    const calm = smoothstep(0.55, 0.9, abs(lat)).toVar();
    const line = lat.add(swirled).add(bent.mul(calm.mul(-0.4).add(1.5))).toVar();
    const broad = lineNoise(line.mul(9).add(40)).toVar();
    const narrow = lineNoise(line.mul(27).add(90)).toVar();
    const fine = lineNoise(line.mul(95).add(210)).toVar();
    const colour = mix(tone("giantCream"), tone("giantAmber"), smoothstep(0.35, 0.75, broad.mul(0.7).add(narrow.mul(0.3)))).toVar();
    colour.assign(mix(colour, tone("giantWhite"), smoothstep(0.55, 0.85, narrow.mul(0.6).add(broad.oneMinus().mul(0.4))).mul(0.8)));
    colour.assign(mix(colour, tone("giantRust"), smoothstep(0.62, 0.9, broad.mul(0.6).add(fine.mul(0.4))).mul(0.75)));
    colour.assign(mix(colour, tone("giantSlate"), calm.mul(0.65)));
    colour.assign(mix(colour, tint.rgb, tint.a));
    colour.mulAssign(fine.sub(0.5).mul(0.16).add(rough).add(1));

    const sunHeight = dot(up, toSun).toVar();
    // Along the way to the sun the light may cross the rings' plane.
    const reach = lat.negate().div(toSun.y.abs().max(1e-4).mul(toSun.y.sign())).toVar();
    const crossing = up.add(toSun.mul(reach));
    const shaded = reach.greaterThan(0).select(ringDensity(crossing.length(), pixel.mul(1.5).max(0.004)), 0).toVar();
    const day = smoothstep(-0.06, 0.18, sunHeight).mul(sunHeight.max(0).mul(0.85).add(0.15));
    const lit = day.mul(shaded.mul(0.82).oneMinus()).toVar();
    // Sunlight that skims the clouds comes out red.
    const low = mix(vec3(1, 0.55, 0.35), vec3(1), smoothstep(0, 0.35, sunHeight));
    const view = normalize(eyeAt.sub(positionLocal));
    const edge = float(1).sub(dot(up, view).max(0)).toVar();
    const haze = edge.mul(edge).mul(edge);
    const seen = mix(colour.mul(edge.mul(-0.35).add(1)), tone("giantHaze"), haze.mul(0.55));
    // The night side has a little of what the rings send back.
    return seen.mul(lit.mul(low).mul(1.15).add(vec3(0.006, 0.007, 0.01)));
}

function ringsSeen(): Node<"vec4">
{
    const at = positionLocal.toVar();
    const r = length(at).toVar();
    const pixel = fwidth(r).toVar();
    const density = ringDensity(r, pixel).toVar();
    // Close by, the rocks take over from the sheet.
    const alpha = density.mul(smoothstep(200, blockReach, length(at.sub(eyeAt)).mul(cloudRadius)).mul(0.85).add(0.15)).toVar();

    const along = dot(at, toSun).toVar();
    // The planet's shadow is a cylinder away from the sun, with a soft edge.
    const beside = sqrt(max(dot(at, at).sub(along.mul(along)), 0));
    const lit = along.lessThan(0).select(smoothstep(0.985, 1.015, beside), 1).toVar();
    const view = normalize(at.sub(eyeAt));
    // From the side the sun is on they are bright; from the other only what comes through, most of it where they are thin.
    const same = eyeAt.y.mul(toSun.y).greaterThan(0);
    const through = density.oneMinus().mul(0.45).add(0.12);
    const forward = max(dot(view, toSun), 0).pow(8).mul(0.9);
    const colour = mix(tone("ringDust"), tone("ringIce"), smoothstep(0.05, 0.5, density.add(lineNoise(r.mul(31)).sub(0.5).mul(0.3))));
    const bright = same.select(float(1.25), through).add(forward.mul(density.oneMinus()));
    const steep = min(abs(toSun.y).mul(3), 1).mul(0.4).add(0.6);
    return vec4(colour.mul(bright.mul(steep).mul(lit).add(0.012)), alpha);
}

/** How far off the blocks of ice are seen, half the cube they repeat in, how many there are and how far above and below the rings' plane they stray, in metres. */
const blockReach = 3000;
const blockCount = 1500;
const blockSpread = 70;

interface Block {
    at: Vector3;
    size: number;
    turn: Quaternion;
}

function makeBlocks(): Block[]
{
    const next = random(giant.terrain.seed);
    return Array.from({ length: blockCount }, () => ({
        at: new Vector3(next() * 2 * blockReach, (next() + next() - 1) * blockSpread, next() * 2 * blockReach),
        // Many small ones and a few as big as a house.
        size: 3 + 55 * next() ** 6,
        turn: new Quaternion(next() - 0.5, next() - 0.5, next() - 0.5, next() - 0.5).normalize(),
    }));
}

const blocks = features.outerWorlds ? makeBlocks() : [];
let blockMesh: InstancedMesh | null = null;
const [blockAt, blockSize, blockMatrix] = [new Vector3(), new Vector3(), new Matrix4()];

function buildBlocks(): InstancedMesh
{
    const shape = new IcosahedronGeometry(1, 1);
    const corners = shape.getAttribute("position");
    for (let i = 0; i < corners.count; i++)
    {
        const [x, y, z] = [corners.getX(i), corners.getY(i), corners.getZ(i)];
        // The same for every triangle that shares a corner, so the block stays closed.
        const out = 0.8 + 0.25 * Math.sin(5 * x + 3 * z) * Math.cos(4 * y - 2 * x);
        corners.setXYZ(i, x * out, y * out * 0.75, z * out);
    }
    shape.computeVertexNormals();
    const mesh = new InstancedMesh(shape, new MeshLambertNodeMaterial({ fog: false }), blockCount);
    mesh.quaternion.copy(stance);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
}

const wrapped = (offset: number): number => offset - 2 * blockReach * Math.round(offset / (2 * blockReach));

// Lays the blocks out round the camera, which is at a place in the giant's own frame in metres.
function placeBlocks(place: Vector3): void
{
    const out = Math.hypot(place.x, place.z);
    const band = ringBands.find(({ from, to }) => out > from * giant.radius && out < to * giant.radius);
    if (!band || Math.abs(place.y) > blockReach)
    {
        if (blockMesh) {blockMesh.visible = false;}
        return;
    }
    blockMesh ??= buildBlocks();
    blockMesh.visible = ready(blockMesh);
    blockMesh.count = Math.round(blockCount * band.dense[1]);
    const along = place.dot(toSun.value);
    const shaded = along < 0 && Math.sqrt(place.lengthSq() - along * along) < cloudRadius;
    (blockMesh.material as MeshLambertNodeMaterial).color.set(color("ringIce")).multiplyScalar(shaded ? 0.02 : 1);
    for (const [n, { at, size, turn }] of blocks.slice(0, blockMesh.count).entries())
    {
        blockAt.set(wrapped(at.x - place.x), at.y - place.y, wrapped(at.z - place.z));
        // They grow out of nothing at the edge of the cube.
        const seen = 1 - smooth(0.6 * blockReach, blockReach, blockAt.length());
        blockMesh.setMatrixAt(n, blockMatrix.compose(blockAt, turn, blockSize.setScalar(size * seen)));
    }
    blockMesh.instanceMatrix.needsUpdate = true;
}

const axis = new Vector3(...giant.terrain.axis);
const stance = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), axis);
const upright = stance.clone().invert();

/** The clouds and the rings. */
const parts: Mesh[] = [];

function place(mesh: Mesh): void
{
    parts.push(mesh);
    mesh.quaternion.copy(stance);
    mesh.scale.setScalar(cloudRadius);
    scene.add(mesh);
    addBody(mesh, giant.position);
}

function build(): void
{
    // The air of the planet the camera is at lies over both as part of its sky, so neither takes the fog's.
    const cloudMaterial = new MeshBasicNodeMaterial({ fog: false });
    cloudMaterial.colorNode = Fn(clouds)();
    place(new Mesh(new SphereGeometry(1, 256, 128), cloudMaterial));

    const ringMaterial = new MeshBasicNodeMaterial({ fog: false, transparent: true, depthWrite: false, side: DoubleSide });
    ringMaterial.colorNode = Fn(ringsSeen)();
    const disc = new RingGeometry(rings.inner / cloudShare, rings.outer / cloudShare, 256, 6).rotateX(-Math.PI / 2);
    place(new Mesh(disc, ringMaterial));
}

if (features.outerWorlds) {build();}

/** Sets where the giant is seen and lit from; call once per frame after the camera is placed. */
export function updateGiant(): void
{
    const { x, y, z } = relative(giant, eye);
    const place = new Vector3(x, y, z).applyQuaternion(upright);
    eyeAt.value.copy(place).divideScalar(cloudRadius);
    const light = relative(giant, sun.position);
    toSun.value.set(light.x, light.y, light.z).normalize().applyQuaternion(upright);
    for (const mesh of parts) {mesh.visible = ready(mesh);}
    if (features.outerWorlds) {placeBlocks(place);}
}
